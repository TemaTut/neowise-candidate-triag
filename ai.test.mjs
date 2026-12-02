import { test } from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { classifyWithTimeout, AI_TIMEOUT_MS } from "./ai.mjs";
import { classify } from "./mock-ai.mjs";

test("AI operation is aborted through AbortSignal after 300 ms", async () => {
  assert.equal(AI_TIMEOUT_MS, 300);
  const startedAt = performance.now();
  let operation;
  const result = classifyWithTimeout("[timeout]", {
    classifyImpl(text, options) {
      operation = classify(text, options);
      return operation;
    }
  });

  await assert.rejects(result, /AI timeout/);
  assert.ok(performance.now() - startedAt >= AI_TIMEOUT_MS - 10);
  await assert.rejects(operation, { name: "AbortError", code: "ABORT_ERR" });
});

test("300 ms timeout does not wait for a model that ignores AbortSignal", { timeout: 2000 }, async () => {
  let modelSignal;
  let rejectModel;
  const startedAt = performance.now();
  const result = classifyWithTimeout("Заявка", {
    classifyImpl(_text, { signal }) {
      modelSignal = signal;
      return new Promise((_, reject) => {
        rejectModel = reject;
      });
    }
  });

  try {
    await assert.rejects(result, /AI timeout/);
    assert.ok(performance.now() - startedAt >= 290);
    assert.equal(modelSignal.aborted, true);
  } finally {
    rejectModel(new Error("Late model error"));
  }

  // Node test runner reports an unhandled rejection if the late error escapes.
  await setImmediate();
});
