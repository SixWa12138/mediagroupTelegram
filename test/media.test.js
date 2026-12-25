import assert from "node:assert/strict";
import test from "node:test";
import { buildRequests, extractMedia } from "../src/media.js";

test("ignore unsupported media, including animations with a document field", () => {
  const animation = { file_id: "gif" };
  for (const fields of [{ animation, document: animation }, { voice: {} }, { photo: [] }, { text: "hi" }]) {
    assert.equal(extractMedia({ message_id: 5, ...fields }), null);
  }
});

test("send visuals by message ID, then copy documents and audio in their original order", () => {
  const video = { file_id: "clip", duration: 4, width: 800, height: 600, file_size: 5000 };
  const photo = [
    { file_id: "full", width: 800, height: 600 },
    { file_id: "thumb", width: 80, height: 60 },
  ];
  const items = [
    { message_id: 10, audio: { file_id: "music" } },
    { message_id: 11, video, caption: "omitted" },
    { message_id: 9, photo },
    { message_id: 8, document: { file_id: "pdf" } },
  ].map(extractMedia);
  assert.deepEqual(items[0], { id: 10, type: "audio" });
  assert.deepEqual(items[3], { id: 8, type: "document" });
  assert.deepEqual(buildRequests(42, items), [
    {
      method: "sendMediaGroup",
      body: {
        chat_id: 42,
        media: [
          { type: "photo", media: "full" },
          { type: "video", media: "clip", duration: 4, width: 800, height: 600, supports_streaming: true },
        ],
      },
    },
    { method: "copyMessage", body: { chat_id: 42, from_chat_id: 42, message_id: 8 } },
    { method: "copyMessage", body: { chat_id: 42, from_chat_id: 42, message_id: 10 } },
  ]);
});

test("a single photo or video alongside a document uses the single-file API", () => {
  const document = { id: 1, type: "document" };
  const copy = { method: "copyMessage", body: { chat_id: 7, from_chat_id: 7, message_id: 1 } };
  const photo = { id: 2, type: "photo", media: "pic" };
  assert.deepEqual(buildRequests(7, [document, photo]), [
    { method: "sendPhoto", body: { chat_id: 7, photo: "pic" } },
    copy,
  ]);
  const video = { id: 3, type: "video", media: "vid", duration: 5 };
  assert.deepEqual(buildRequests(7, [document, video]), [
    { method: "sendVideo", body: { chat_id: 7, video: "vid", duration: 5, supports_streaming: true } },
    copy,
  ]);
});

test("album boundaries preserve all photos without a one-item tail", () => {
  for (const sizes of [[2], [10], [9, 2], [10, 2], [10, 10], [10, 9, 2]]) {
    const length = sizes.reduce((sum, size) => sum + size, 0);
    const items = Array.from({ length }, (_, i) => ({ id: i + 1, type: "photo", media: String(i) }));
    const requests = buildRequests(101, items);
    assert.ok(requests.every(({ method }) => method === "sendMediaGroup"));
    assert.deepEqual(requests.map(({ body }) => body.media.length), sizes);
    assert.deepEqual(requests.flatMap(({ body }) => body.media.map(item => item.media)), items.map(item => item.media));
  }
});
