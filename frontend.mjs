export const MAX_BODY_BYTES = 16 * 1024;

export function requestByteLength(text) {
  return new TextEncoder().encode(JSON.stringify({ text })).length;
}

export function createTriageHandler({ render, fetchImpl = globalThis.fetch }) {
  let latestRequestId = 0;
  let controller;

  return async function submit(text) {
    const requestId = ++latestRequestId;
    controller?.abort();
    controller = undefined;

    if (typeof text !== "string" || !text.trim()) {
      render({ status: "invalid_input" });
      return;
    }

    if (requestByteLength(text) > MAX_BODY_BYTES) {
      render({ status: "payload_too_large" });
      return;
    }

    controller = new AbortController();
    const signal = controller.signal;

    render({ status: "loading" });

    try {
      const reply = await fetchImpl("/api/triage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
        signal
      });

      const data = await reply.json();
      if (requestId !== latestRequestId) return;
      render(data);
    } catch {
      if (requestId !== latestRequestId) return;
      render({ status: "manual_review" });
    } finally {
      if (requestId === latestRequestId) controller = undefined;
    }
  };
}

export function mountTriageForm(page, { fetchImpl, clipboard = globalThis.navigator?.clipboard } = {}) {
  const form = page.querySelector("form");
  const message = page.querySelector("#message");
  const status = page.querySelector("#status");
  const statusText = page.querySelector("#status-text");
  const spinner = page.querySelector("#spinner");
  const resultContent = page.querySelector("#result-content");
  const topicElement = page.querySelector("#topic");
  const draftElement = page.querySelector("#draft");
  const copyButton = page.querySelector("#copy");
  const copyStatus = page.querySelector("#copy-status");
  const characterCount = page.querySelector("#character-count");
  const byteCount = page.querySelector("#byte-count");
  const inputMeta = page.querySelector("#input-meta");

  const topics = {
    delivery: "Доставка",
    pricing: "Стоимость",
    other: "Другое"
  };

  let viewVersion = 0;

  function updateInputIndicators() {
    const bytes = requestByteLength(message.value);
    characterCount.textContent = `${message.value.length} символов`;
    byteCount.textContent = `${bytes.toLocaleString("ru-RU")} / ${MAX_BODY_BYTES.toLocaleString("ru-RU")} байт`;
    inputMeta.dataset.overLimit = String(bytes > MAX_BODY_BYTES);
  }

  function render(data) {
    viewVersion++;
    resultContent.hidden = true;
    topicElement.textContent = "";
    draftElement.value = "";
    copyStatus.textContent = "";
    spinner.hidden = true;

    status.dataset.state = data.status;

    if (data.status === "loading") {
      spinner.hidden = false;
      statusText.textContent = "Обработка заявки...";
    } else if (data.status === "ready") {
      statusText.textContent = "Черновик успешно подготовлен.";

      topicElement.textContent = topics[data.topic];
      draftElement.value = data.draft;

      resultContent.hidden = false;
    } else if (data.status === "invalid_input") {
      statusText.textContent = "Введите текст заявки.";
    } else if (data.status === "payload_too_large") {
      statusText.textContent =
        "Заявка слишком большая. Сократите текст и повторите попытку.";
    } else {
      status.dataset.state = "manual_review";
      statusText.textContent =
        "Необходимо обработать заявку вручную.";
    }
  }

  const submit = createTriageHandler({ render, fetchImpl });

  message.addEventListener("input", updateInputIndicators);
  draftElement.addEventListener("input", () => {
    viewVersion++;
    copyStatus.textContent = "";
  });
  updateInputIndicators();

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    submit(message.value);
  });

  message.addEventListener("keydown", (event) => {
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.isComposing
    ) {
      event.preventDefault();

      if (!event.repeat) {
        form.requestSubmit();
      }
    }
  });

  copyButton.addEventListener("click", async () => {
    if (resultContent.hidden || !draftElement.value) return;

    const version = ++viewVersion;

    try {
      await clipboard.writeText(draftElement.value);

      if (version === viewVersion) {
        copyStatus.textContent = "Скопировано";
      }
    } catch {
      if (version === viewVersion) {
        copyStatus.textContent = "Не удалось скопировать ответ.";
      }
    }
  });
}
