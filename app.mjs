import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { classify as mockClassify } from "./mock-ai.mjs";

export const TOPICS = new Set(["delivery", "pricing", "other"]);
export const MODEL_TIMEOUT_MS = 300;
const MAX_BODY_BYTES = 64 * 1024;

export const INVALID_INPUT = Object.freeze({ status: "invalid_input" });
export const MANUAL_REVIEW = Object.freeze({ status: "manual_review", topic: null, draft: null });

class ModelTimeoutError extends Error {}

// Тело запроса → текст заявки или null, если ввод некорректный:
// битый JSON, не объект, нет поля text, не строка, пустая строка или одни пробелы.
export function parseTriageInput(raw) {
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return null;
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) return null;
  const { text } = body;
  if (typeof text !== "string" || text.trim() === "") return null;
  return text;
}

// Ответ модели — это недоверенные данные, даже при HTTP 200.
// Принимаем только JSON-объект с темой из списка и непустым черновиком.
export function parseModelOutput(raw) {
  if (typeof raw !== "string") return null;
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) return null;
  const { topic, draft } = data;
  if (!TOPICS.has(topic)) return null;
  if (typeof draft !== "string" || draft.trim() === "") return null;
  return { topic, draft: draft.trim() };
}

// Ждём модель не дольше timeoutMs. По таймауту отменяем вызов через signal,
// а Promise.race гарантирует ответ, даже если модель signal не учитывает.
async function callModel(classify, text, timeoutMs) {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new ModelTimeoutError(`model did not answer in ${timeoutMs} ms`));
    }, timeoutMs);
  });
  try {
    return await Promise.race([classify(text, { signal: controller.signal }), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

// Любой сбой модели → manual_review: заявку разбирает человек, черновика нет.
// Причину пишем в лог, чтобы считать долю сбоев, но наружу не отдаём.
export async function triage(text, { classify = mockClassify, timeoutMs = MODEL_TIMEOUT_MS, log = () => {} } = {}) {
  let raw;
  try {
    raw = await callModel(classify, text, timeoutMs);
  } catch (error) {
    log(error instanceof ModelTimeoutError ? "model_timeout" : "model_error");
    return MANUAL_REVIEW;
  }
  const result = parseModelOutput(raw);
  if (!result) {
    log("invalid_model_output");
    return MANUAL_REVIEW;
  }
  return { status: "ready", ...result };
}

async function readBody(request, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function sendJson(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

function sendFile(response, contentType, content) {
  response.writeHead(200, { "Content-Type": contentType });
  response.end(content);
}

export async function createApp(options = {}) {
  const html = await readFile(new URL("./index.html", import.meta.url));
  const uiScript = await readFile(new URL("./ui.mjs", import.meta.url));

  return createServer(async (request, response) => {
    try {
      if (request.method === "GET" && request.url === "/") {
        return sendFile(response, "text/html; charset=utf-8", html);
      }
      if (request.method === "GET" && request.url === "/ui.mjs") {
        return sendFile(response, "text/javascript; charset=utf-8", uiScript);
      }
      if (request.method !== "POST" || request.url !== "/api/triage") {
        return sendJson(response, 404, { status: "not_found" });
      }

      const raw = await readBody(request, MAX_BODY_BYTES);
      const text = raw === null ? null : parseTriageInput(raw);
      if (text === null) return sendJson(response, 400, INVALID_INPUT);

      return sendJson(response, 200, await triage(text, options));
    } catch {
      if (!response.headersSent) sendJson(response, 500, { status: "server_error" });
    }
  });
}
