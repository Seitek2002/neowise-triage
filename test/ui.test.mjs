import { test } from "node:test";
import assert from "node:assert/strict";
import { createTriageClient, MESSAGES, toView } from "../ui.mjs";

test("manual_review: черновика нет, менеджер видит просьбу разобрать вручную", () => {
  const view = toView(200, { status: "manual_review", topic: null, draft: null });
  assert.equal(view.kind, "manual_review");
  assert.equal(view.draft, null);
  assert.equal(view.topic, null);
  assert.equal(view.message, MESSAGES.manual_review);
});

test("ready: тема переводится для менеджера, черновик передаётся как есть", () => {
  const view = toView(200, { status: "ready", topic: "pricing", draft: "Спасибо за обращение." });
  assert.equal(view.kind, "ready");
  assert.equal(view.topic, "Цена и стоимость");
  assert.equal(view.draft, "Спасибо за обращение.");
});

test("сеть упала: черновика нет, понятное сообщение", async () => {
  const requestTriage = createTriageClient(async () => {
    throw new TypeError("Failed to fetch");
  });
  const view = await requestTriage("Где мой заказ?");
  assert.equal(view.kind, "error");
  assert.equal(view.draft, null);
});

test("опоздавший ответ старой заявки не перезаписывает свежий результат", async () => {
  const reply = (body, delayMs) =>
    new Promise((resolve) =>
      setTimeout(() => resolve({ status: 200, json: async () => body }), delayMs),
    );
  const answers = [
    reply({ status: "ready", topic: "delivery", draft: "Старый черновик" }, 80),
    reply({ status: "manual_review", topic: null, draft: null }, 10),
  ];
  const requestTriage = createTriageClient(() => answers.shift());

  const first = requestTriage("старая заявка");
  const second = requestTriage("новая заявка");

  assert.equal((await second).kind, "manual_review");
  assert.equal(await first, null);
});
