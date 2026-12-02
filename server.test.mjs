import { test } from "node:test";
import assert from "node:assert/strict";

const url = "http://127.0.0.1:3000/api/triage";

const scenarios = [
  "[timeout]",
  "[error]",
  "[bad-json]",
  "[bad-topic]",
  "[empty-draft]"
];

for (const text of scenarios) {
  test(`AI failure: ${text}`, async () => {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text })
    });

    assert.equal(response.status, 200);

    assert.deepEqual(await response.json(), {
      status: "manual_review",
      topic: null,
      draft: null
    });
  });
}

for (const body of ["{}", '{"text":""}', '{"text":"   "}', '{"text":123}', "{"]) {
  test(`Invalid input: ${body}`, async () => {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body
    });

    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), {
      status: "invalid_input"
    });
  });
}

test("Successful AI response", async () => {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: "Сколько стоит доставка?" })
  });

  assert.equal(response.status, 200);

  const data = await response.json();

  assert.equal(data.status, "ready");
  assert.ok(["delivery", "pricing", "other"].includes(data.topic));
  assert.equal(typeof data.draft, "string");
  assert.ok(data.draft.trim().length > 0);
});