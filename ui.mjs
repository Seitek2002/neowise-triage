// Логика страницы без DOM: её проверяют тесты, а index.html только рисует результат.

export const TOPIC_LABELS = Object.freeze({
  delivery: "Доставка",
  pricing: "Цена и стоимость",
  other: "Другое",
});

export const MESSAGES = Object.freeze({
  ready: "Готово. Проверьте черновик и решите, что отправить клиенту.",
  manual_review: "ИИ не смог разобрать эту заявку. Разберите её вручную: определите тему и напишите ответ сами.",
  invalid_input: "Введите текст заявки.",
  error: "Сервис недоступен. Попробуйте ещё раз или разберите заявку вручную.",
});

// Ответ API → то, что видит менеджер. Черновик есть только у ready,
// во всех остальных случаях draft = null, и страница стирает старый черновик.
export function toView(httpStatus, body) {
  if (httpStatus === 200 && body?.status === "ready") {
    return {
      kind: "ready",
      topic: TOPIC_LABELS[body.topic] ?? body.topic,
      draft: body.draft,
      message: MESSAGES.ready,
    };
  }
  if (httpStatus === 200 && body?.status === "manual_review") {
    return { kind: "manual_review", topic: null, draft: null, message: MESSAGES.manual_review };
  }
  if (httpStatus === 400) {
    return { kind: "invalid_input", topic: null, draft: null, message: MESSAGES.invalid_input };
  }
  return { kind: "error", topic: null, draft: null, message: MESSAGES.error };
}

// Если менеджер отправил новую заявку, пока старая ещё разбирается, старый запрос
// отменяется, а его опоздавший ответ игнорируется (возвращается null).
export function createTriageClient(fetchImpl = globalThis.fetch) {
  let latest = 0;
  let controller = null;

  return async function requestTriage(text) {
    controller?.abort();
    controller = new AbortController();
    const id = ++latest;
    try {
      const response = await fetchImpl("/api/triage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
        signal: controller.signal,
      });
      const body = await response.json().catch(() => null);
      if (id !== latest) return null;
      return toView(response.status, body);
    } catch {
      if (id !== latest) return null;
      return toView(0, null);
    }
  };
}
