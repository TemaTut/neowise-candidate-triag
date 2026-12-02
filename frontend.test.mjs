import { test } from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import {
  createTriageHandler,
  MAX_BODY_BYTES,
  mountTriageForm,
  requestByteLength
} from "./frontend.mjs";

const fresh = {
  status: "ready",
  topic: "pricing",
  draft: "Ответ на новую заявку"
};

function setupForm({ clipboard } = {}) {
  // У отредактированной textarea свойства value и textContent независимы.
  const elements = new Map([
    "form", "#message", "#status", "#status-text", "#spinner", "#result-content",
    "#topic", "#draft", "#copy", "#copy-status", "#character-count", "#byte-count",
    "#input-meta"
  ].map((selector) => [
    selector, Object.assign(new EventTarget(), { value: "", dataset: {} })
  ]));
  const element = (selector) => elements.get(selector);
  const form = element("form");
  const message = element("#message");
  const requests = [];

  form.requestSubmit = () => form.dispatchEvent(new Event("submit", { cancelable: true }));
  mountTriageForm({ querySelector: element }, {
    clipboard,
    async fetchImpl(url, { body }) {
      const { text } = JSON.parse(body);
      requests.push({ url, text });
      return {
        json: async () => text === "[error]"
          ? { status: "manual_review", topic: null, draft: null }
          : fresh
      };
    }
  });

  return {
    element,
    message,
    requests,
    async submit(text) {
      message.value = text;
      form.requestSubmit();
      await setImmediate();
    }
  };
}

function setup() {
  const requests = [];
  const states = [];

  // Имитатор специально игнорирует отмену запроса:
  // проверяем защиту requestId даже при позднем ответе.
  const fetchImpl = (_url, options) => new Promise((resolve, reject) => {
    requests.push({ options, resolve, reject });
  });

  const submit = createTriageHandler({
    fetchImpl,
    render: (state) => states.push(state)
  });

  return { requests, states, submit };
}

test("Older response cannot replace the latest result", async () => {
  const { requests, states, submit } = setup();

  const first = submit("Доставка");
  const second = submit("Стоимость");

  assert.equal(requests[0].options.signal.aborted, true);
  assert.equal(requests[1].options.signal.aborted, false);

  requests[1].resolve({ json: async () => fresh });
  await second;

  requests[0].resolve({
    json: async () => ({
      status: "ready",
      topic: "delivery",
      draft: "Устаревший ответ"
    })
  });
  await first;

  assert.deepEqual(states, [
    { status: "loading" },
    { status: "loading" },
    fresh
  ]);
});

test("Older request error cannot replace the latest result", async () => {
  const { requests, states, submit } = setup();

  const first = submit("Доставка");
  const second = submit("Стоимость");

  requests[1].resolve({ json: async () => fresh });
  await second;

  requests[0].reject(new Error("Old request failed"));
  await first;

  assert.deepEqual(states, [
    { status: "loading" },
    { status: "loading" },
    fresh
  ]);
});

test("Network failure of the latest request leads to manual review", async () => {
  const { requests, states, submit } = setup();
  const older = submit("Доставка");
  const latest = submit("Уточните стоимость");

  requests[1].reject(new TypeError("Failed to fetch"));
  await latest;
  requests[0].resolve({ json: async () => fresh });
  await older;

  const retry = submit("Повторный запрос");
  requests[2].resolve({ json: async () => fresh });
  await retry;

  assert.deepEqual(states, [
    { status: "loading" },
    { status: "loading" },
    { status: "manual_review" },
    { status: "loading" },
    fresh
  ]);
});

test("Empty input is rejected in the frontend", async () => {
  const { requests, states, submit } = setup();
  await submit("  \n");

  assert.equal(requests.length, 0);
  assert.deepEqual(states, [{ status: "invalid_input" }]);
});

test("Oversized UTF-8 JSON request is rejected in the frontend", async () => {
  const { requests, states, submit } = setup();
  const text = "я".repeat(MAX_BODY_BYTES);
  assert.ok(requestByteLength(text) > MAX_BODY_BYTES);
  await submit(text);

  assert.equal(requests.length, 0);
  assert.deepEqual(states, [{ status: "payload_too_large" }]);
});

test("Request byte count includes JSON encoding overhead", () => {
  assert.equal(requestByteLength(""), Buffer.byteLength('{"text":""}'));
  const text = '«Цена» "500"\n🧾';
  assert.equal(requestByteLength(text), Buffer.byteLength(JSON.stringify({ text })));
});

test("AI failure clears an edited draft and shows manual review", async () => {
  const { element, requests, submit } = setupForm();
  const draft = element("#draft");
  const result = element("#result-content");
  const status = element("#status");

  await submit("Сколько стоит доставка?");
  assert.equal(status.dataset.state, "ready");
  assert.equal(result.hidden, false);
  assert.equal(element("#topic").textContent, "Стоимость");
  assert.equal(draft.value, fresh.draft);

  draft.value = "Отредактированный ответ";
  draft.dispatchEvent(new Event("input"));

  await submit("[error]");

  assert.deepEqual(requests, [
    { url: "/api/triage", text: "Сколько стоит доставка?" },
    { url: "/api/triage", text: "[error]" }
  ]);
  assert.equal(draft.value, "");
  assert.equal(result.hidden, true);
  assert.equal(status.dataset.state, "manual_review");
  assert.equal(element("#status-text").textContent, "Необходимо обработать заявку вручную.");
});

test("Enter submits once and Shift+Enter leaves the native newline available", async () => {
  const { message, requests } = setupForm();
  message.value = "Текст заявки";

  const shiftEnter = Object.assign(new Event("keydown", { cancelable: true }), {
    key: "Enter", shiftKey: true
  });
  message.dispatchEvent(shiftEnter);
  assert.equal(shiftEnter.defaultPrevented, false);
  assert.equal(requests.length, 0);

  const enter = Object.assign(new Event("keydown", { cancelable: true }), {
    key: "Enter", shiftKey: false
  });
  message.dispatchEvent(enter);
  await setImmediate();

  assert.equal(enter.defaultPrevented, true);
  assert.deepEqual(requests, [{ url: "/api/triage", text: "Текст заявки" }]);
});

test("Manual review blocks copying an old draft and ignores a late clipboard result", async () => {
  const copies = [];
  let finishCopy;
  const { element, submit } = setupForm({
    clipboard: {
      writeText(text) {
        copies.push(text);
        return new Promise((resolve) => {
          finishCopy = resolve;
        });
      }
    }
  });
  const copy = element("#copy");
  const draft = element("#draft");
  const copyStatus = element("#copy-status");

  await submit("Сколько стоит услуга?");
  draft.value = "Отредактированный ответ";
  draft.dispatchEvent(new Event("input"));
  copy.dispatchEvent(new Event("click"));
  assert.deepEqual(copies, ["Отредактированный ответ"]);

  await submit("[error]");
  copy.dispatchEvent(new Event("click"));
  finishCopy();
  await setImmediate();

  assert.deepEqual(copies, ["Отредактированный ответ"]);
  assert.equal(copyStatus.textContent, "");
});

test("Editing the draft ignores late feedback from copying the previous text", async () => {
  let finishCopy;
  const { element, submit } = setupForm({
    clipboard: {
      writeText() {
        return new Promise((resolve) => {
          finishCopy = resolve;
        });
      }
    }
  });
  await submit("Сколько стоит услуга?");
  element("#copy").dispatchEvent(new Event("click"));
  const draft = element("#draft");
  draft.value = "Отредактированный ответ";
  draft.dispatchEvent(new Event("input"));
  finishCopy();
  await setImmediate();

  assert.equal(element("#copy-status").textContent, "");
});

test("Clipboard rejection is shown to the user", async () => {
  const { element, submit } = setupForm({
    clipboard: {
      async writeText() {
        throw new Error("Clipboard access denied");
      }
    }
  });
  await submit("Сколько стоит услуга?");
  element("#copy").dispatchEvent(new Event("click"));
  await setImmediate();

  assert.equal(element("#copy-status").textContent, "Не удалось скопировать ответ.");
});

test("Form displays the exact UTF-8 byte limit and blocks one byte over", async () => {
  const { element, message, requests, submit } = setupForm();
  const cyrillic = "я".repeat(8186);

  for (const [expectedBytes, text] of [
    [16_383, cyrillic],
    [16_384, cyrillic + "a"],
    [16_385, cyrillic + "я"]
  ]) {
    const requestCount = requests.length;
    const overLimit = expectedBytes > 16_384;
    message.value = text;
    message.dispatchEvent(new Event("input"));

    assert.equal(requestByteLength(text), expectedBytes);
    assert.equal(element("#byte-count").textContent,
      `${expectedBytes.toLocaleString("ru-RU")} / ${(16_384).toLocaleString("ru-RU")} байт`);
    assert.equal(element("#input-meta").dataset.overLimit, String(overLimit));

    await submit(text);
    assert.equal(requests.length, requestCount + (overLimit ? 0 : 1));
    assert.equal(element("#status").dataset.state, overLimit ? "payload_too_large" : "ready");
  }
});
