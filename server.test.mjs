import { test } from "node:test";
import assert from "node:assert/strict";

const url = "http://127.0.0.1:3000/api/triage";
const MAX_BODY_BYTES = 16 * 1024;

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
      headers: {
        "Content-Type": "application/json"
      },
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

for (const body of [
  "{}",
  '{"text":""}',
  '{"text":"   "}',
  '{"text":123}',
  "{"
]) {
  test(`Invalid input: ${body}`, async () => {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body
    });

    assert.equal(response.status, 400);

    assert.deepEqual(await response.json(), {
      status: "invalid_input"
    });
  });
}

for (const [topic, text] of [
  ["delivery", "Когда доставите заказ?"],
  ["pricing", "Какая цена консультации?"],
  ["other", "Как изменить номер телефона?"]
]) {
  test(`AI classifies the request as ${topic}`, async () => {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text })
    });

    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.status, "ready");
    assert.equal(data.topic, topic);
    assert.equal(typeof data.draft, "string");
    assert.ok(data.draft.trim().length > 0);
  });
}

for (const [encoding, character] of [["ASCII", "a"], ["Cyrillic", "я"]]) {
  for (const size of [MAX_BODY_BYTES - 1, MAX_BODY_BYTES, MAX_BODY_BYTES + 1]) {
    test(`Request size limit: ${encoding} JSON at ${size} bytes`, async () => {
      const overhead = Buffer.byteLength(JSON.stringify({ text: "" }));
      const available = size - overhead;
      const bytesPerCharacter = Buffer.byteLength(character);
      const text = character.repeat(Math.floor(available / bytesPerCharacter))
        + "a".repeat(available % bytesPerCharacter);
      const body = JSON.stringify({ text });
      assert.equal(Buffer.byteLength(body), size);

      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body
      });
      const data = await response.json();

      if (size > MAX_BODY_BYTES) {
        assert.equal(response.status, 413);
        assert.deepEqual(data, { status: "payload_too_large" });
      } else {
        assert.equal(response.status, 200);
        assert.equal(data.status, "ready");
      }
    });
  }
}

test("Oversized streamed request returns 413", async () => {
  async function* chunks() {
    yield '{"text":"';
    yield "a".repeat(MAX_BODY_BYTES);
    yield '"}';
  }

  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: chunks(),
    duplex: "half"
  });

  assert.equal(response.status, 413);

  assert.deepEqual(await response.json(), {
    status: "payload_too_large"
  });
});
