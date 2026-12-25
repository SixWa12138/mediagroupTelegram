import assert from "node:assert/strict";
import test from "node:test";
import { convertV4MiniflareOptions, Miniflare, Response } from "miniflare";

const bindings = { BOT_TOKEN: "123:test-token", WEBHOOK_SECRET: "local-test-secret" };

function update(id, chatId, fields) {
  return {
    update_id: id,
    message: {
      message_id: id,
      date: Math.floor(Date.now() / 1000),
      chat: { id: chatId, type: "private" },
      from: { id: chatId, is_bot: false, first_name: "Test" },
      ...fields,
    },
  };
}

function photo(fileId) {
  return { photo: [{ file_id: fileId, file_unique_id: fileId, width: 640, height: 480 }] };
}

function setup(t, outboundService) {
  const mf = new Miniflare(convertV4MiniflareOptions({
    cf: false,
    modules: [
      { type: "ESModule", path: "src/index.js" },
      { type: "ESModule", path: "src/media.js" },
    ],
    compatibilityDate: "2026-01-01",
    durableObjects: { CHATS: { className: "ChatSession", useSQLite: true } },
    bindings,
    outboundService,
  }));
  t.after(() => mf.dispose());

  function post(payload, secret = bindings.WEBHOOK_SECRET) {
    return mf.dispatchFetch("https://bot.test/webhook", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Telegram-Bot-Api-Secret-Token": secret },
      body: JSON.stringify(payload),
    });
  }

  async function deliver(payload) {
    const response = await post(payload);
    assert.equal(response.status, 200);
    const body = await response.text();
    if (!body) return null;
    const reply = JSON.parse(body);
    assert.equal(reply.method, "sendMessage");
    assert.equal(reply.chat_id, payload.message.chat.id);
    return reply;
  }

  return { post, deliver };
}

test("webhook authenticates, isolates private chats and emits one album across retries", async (t) => {
  const sent = [];
  const { post, deliver } = setup(t, async request => {
    sent.push({ url: request.url, method: request.method, body: await request.json() });
    return Response.json({ ok: true, result: [{ message_id: 20 }, { message_id: 21 }] });
  });
  const start = update(1, 101, { text: "/start" });
  const rejected = await post(start, "incorrect");
  assert.ok([401, 403].includes(rejected.status));
  const help = await deliver(start);
  assert.deepEqual(help.reply_markup.keyboard.flat().map(button => button.text), ["开始", "结束"]);
  assert.equal(help.reply_markup.is_persistent, true);

  assert.match((await deliver(update(2, 101, { text: "开始" }))).text, /结束/);
  const first = update(3, 101, photo("first"));
  assert.equal(await deliver(first), null);
  assert.equal(await deliver(first), null);
  assert.match((await deliver(update(4, 202, { text: "开始" }))).text, /结束/);
  assert.equal(await deliver(update(5, 202, photo("other-chat"))), null);
  assert.match((await deliver(update(6, 202, { text: "结束" }))).text, /至少.*[两2]/);
  assert.equal(await deliver(update(7, 101, photo("second"))), null);

  const end = update(8, 101, { text: "结束" });
  assert.equal(await deliver(end), null);
  assert.equal(await deliver(end), null);
  await t.waitFor(() => assert.ok(sent.length), { timeout: 5000 });
  assert.deepEqual(sent, [{
    url: `https://api.telegram.org/bot${bindings.BOT_TOKEN}/sendMediaGroup`,
    method: "POST",
    body: { chat_id: 101, media: [{ type: "photo", media: "first" }, { type: "photo", media: "second" }] },
  }]);
});

test("a Telegram 429 retries only the rate-limited document", async (t) => {
  const attempts = [];
  const { deliver } = setup(t, async request => {
    assert.ok(request.url.endsWith("/copyMessage"));
    const { message_id } = await request.json();
    attempts.push(message_id);
    if (attempts.length === 2) {
      return Response.json({
        ok: false, error_code: 429, parameters: { retry_after: 1 },
      }, { status: 429 });
    }
    return Response.json({ ok: true, result: { message_id: 100 + message_id } });
  });

  await deliver(update(10, 303, { text: "开始" }));
  for (const id of [11, 12]) {
    const document = { file_id: String(id), file_unique_id: String(id) };
    assert.equal(await deliver(update(id, 303, { document })), null);
  }
  assert.equal(await deliver(update(13, 303, { text: "结束" })), null);
  await t.waitFor(() => assert.ok(attempts.length >= 3), { timeout: 5000 });
  assert.deepEqual(attempts, [11, 12, 12]);
});
