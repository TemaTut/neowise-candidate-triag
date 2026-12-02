import { classify } from "./mock-ai.mjs";

export const AI_TIMEOUT_MS = 300;

export async function classifyWithTimeout(text, { classifyImpl = classify } = {}) {
  const controller = new AbortController();
  let timer;

  try {
    return await Promise.race([
      classifyImpl(text, { signal: controller.signal }),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error("AI timeout"));
          controller.abort();
        }, AI_TIMEOUT_MS);
      })
    ]);
  } finally {
    clearTimeout(timer);
  }
}
