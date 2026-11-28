import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createApp, MANUAL_REVIEW, triage } from "../app.mjs";

let server;
let baseUrl;

before(async () => {
  server = await createApp();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(() => new Promise((resolve) => server.close(resolve)));

const postRaw = (body) =>
  fetch(`${baseUrl}/api/triage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });

test("корректная заявка → 200 ready с темой и черновиком", async () => {
  const response = await postRaw(JSON.stringify({ text: "Когда будет доставка заказа?" }));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.status, "ready");
  assert.equal(body.topic, "delivery");
  assert.ok(body.draft.trim().length > 0);
});

test("некорректный ввод → 400 invalid_input", async (t) => {
  const cases = {
    "пустой текст": JSON.stringify({ text: "" }),
    "только пробелы": JSON.stringify({ text: "   " }),
    "нет поля text": JSON.stringify({}),
    "text не строка": JSON.stringify({ text: 42 }),
    "битый JSON": "{text: ",
    "null вместо объекта": "null",
    "массив вместо объекта": "[]",
  };
  for (const [name, body] of Object.entries(cases)) {
    await t.test(name, async () => {
      const response = await postRaw(body);
      assert.equal(response.status, 400);
      assert.deepEqual(await response.json(), { status: "invalid_input" });
    });
  }
});

test("сбой модели → 200 manual_review без темы и черновика", async (t) => {
  for (const marker of ["[timeout]", "[error]", "[bad-json]", "[bad-topic]", "[empty-draft]"]) {
    await t.test(marker, async () => {
      const startedAt = performance.now();
      const response = await postRaw(JSON.stringify({ text: `Где мой заказ? ${marker}` }));
      const elapsed = performance.now() - startedAt;
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), MANUAL_REVIEW);
      // Имитатор на [timeout] думает 1200 мс, а мы ждём не дольше 300 мс.
      assert.ok(elapsed < 800, `ответ пришёл за ${Math.round(elapsed)} мс`);
    });
  }
});

test("таймаут срабатывает, даже если модель игнорирует signal", async () => {
  const reasons = [];
  const neverAnswers = () => new Promise(() => {});
  const startedAt = performance.now();
  const result = await triage("Сколько стоит доставка?", {
    classify: neverAnswers,
    timeoutMs: 50,
    log: (reason) => reasons.push(reason),
  });
  assert.deepEqual(result, MANUAL_REVIEW);
  assert.deepEqual(reasons, ["model_timeout"]);
  assert.ok(performance.now() - startedAt < 500);
});
