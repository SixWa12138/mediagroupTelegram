import { DurableObject } from "cloudflare:workers";
import { setupPage, setupWebhook } from "./admin.js";
import { buildRequests, extractMedia } from "./media.js";

const SESSION_TTL = 24 * 60 * 60 * 1000;
const MAX_ITEMS = 100;

function botId(env) {
  return env.BOT_TOKEN.split(":")[0];
}

function reply(chatId, text) {
  // Telegram executes a Bot API method returned in the Webhook response.
  return Response.json({
    method: "sendMessage",
    chat_id: chatId,
    text,
    reply_markup: {
      keyboard: [[{ text: "开始" }, { text: "结束" }]],
      resize_keyboard: true,
      is_persistent: true,
    },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/" && request.method === "GET") return setupPage(url);
    if (url.pathname === "/setup") return setupWebhook(request, env, url);
    if (url.pathname !== "/webhook") return new Response(null, { status: 404 });
    if (request.method !== "POST") return new Response(null, { status: 405 });
    if (!env.BOT_TOKEN || !env.WEBHOOK_SECRET) return new Response(null, { status: 503 });
    if (request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.WEBHOOK_SECRET) {
      return new Response(null, { status: 403 });
    }

    const update = await request.json().catch(() => null);
    if (!update) return new Response(null, { status: 400 });
    const message = update.message;
    if (message?.chat?.type !== "private" || !Number.isSafeInteger(message.chat.id) ||
        !Number.isSafeInteger(message.message_id) || message.message_id <= 0) {
      return new Response(null);
    }

    const chatId = message.chat.id;
    const text = message.text?.trim();
    if (/^\/(start|help)(@\w+)?(\s|$)/i.test(text)) {
      return reply(chatId, "发送「开始」，再发送要合并的照片、视频、音频或文档，最后发送「结束」。");
    }
    const item = extractMedia(message);
    if (text !== "开始" && text !== "结束" && !item) return new Response(null);

    const chat = env.CHATS.getByName(botId(env) + ":" + chatId);
    const prompt = await chat.receive(chatId, message.message_id, text, item);
    return prompt ? reply(chatId, prompt) : new Response(null);
  },
};

export class ChatSession extends DurableObject {
  async receive(chatId, id, text, item) {
    const { storage } = this.ctx;
    const { kv } = storage;
    const state = kv.get("session") ?? { boundary: 0, expires: 0 };
    if (id <= state.boundary) return;
    if (state.expires <= Date.now()) delete state.items;

    if (item) {
      if (!state.items || state.items.some(entry => entry.id === id)) return;
      if (state.items.length >= MAX_ITEMS) {
        return "本次已收满 100 件。请发「结束」，再分批发送剩余内容。";
      }
      state.items.push(item);
      kv.put("session", state);
      return;
    }

    // Keep the most recent control message ID after closing a batch. A retried
    // Webhook must not reset the next batch or enqueue the same album twice.
    state.boundary = id;
    let prompt;
    const pending = kv.get("delivery");
    state.expires = Date.now() + SESSION_TTL;
    let nextAlarm = state.expires;
    if (text === "开始") {
      state.items = [];
      prompt = "请发送要合并的媒体文件，完成后发送「结束」即可。";
    } else if (!state.items) {
      prompt = "请先发送「开始」。";
    } else if (state.items.length < 2) {
      prompt = state.items.length ? "至少两个文件，请继续发送。" : "请先发送要合并的内容。";
    } else if (pending) {
      prompt = "上一批还在发送，本批已保留。请稍后再发「结束」。";
    } else {
      kv.put("delivery", {
        botId: botId(this.env),
        requests: buildRequests(chatId, state.items),
        attempts: 0,
      });
      delete state.items;
      nextAlarm = Date.now();
    }
    kv.put("session", state);
    if (!pending) await storage.setAlarm(nextAlarm);
    return prompt;
  }

  async alarm() {
    const { storage } = this.ctx;
    const { kv } = storage;
    const pending = kv.get("delivery");
    if (pending && pending.botId !== botId(this.env)) {
      await storage.deleteAll();
      return;
    }
    if (pending) {
      // Only the alarm consumes the batch. Persist progress between calls so a
      // rate limit on a later file doesn't replay the earlier ones.
      const request = pending.requests[0];
      const result = await send(this.env.BOT_TOKEN, request);
      if (!result.ok && result.retryAfter && pending.attempts < 3) {
        pending.attempts++;
        kv.put("delivery", pending);
        await storage.setAlarm(Date.now() + result.retryAfter * 1000);
        return;
      }
      pending.requests.shift();
      pending.attempts = 0;
      if (!result.ok && request.method !== "sendMessage" && !pending.warned) {
        pending.warned = true;
        pending.requests.push({
          method: "sendMessage",
          body: { chat_id: request.body.chat_id, text: "部分内容发送失败，请检查原消息后再试。" },
        });
      }
      if (pending.requests.length) {
        kv.put("delivery", pending);
        await storage.setAlarm(Date.now() + 1000);
        return;
      }
      kv.delete("delivery");
    }

    // Incoming messages may have started a new session during the fetch.
    const state = kv.get("session");
    if (state?.expires > Date.now()) await storage.setAlarm(state.expires);
    else await storage.deleteAll();
  }
}

async function send(token, { method, body }) {
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
      redirect: "manual",
    });
    if (response.status >= 300 && response.status < 400) return { ok: false };
    const data = await response.json();
    if (data.ok) return { ok: true };
    const status = data.error_code ?? response.status;
    console.warn("Telegram API error", method, status);
    if (status === 429) return { retryAfter: data.parameters?.retry_after || 5 };
    return status >= 500 ? { retryAfter: 5 } : { ok: false };
  } catch {
    // Fetch errors may contain the full Bot API URL, including the token.
    console.warn("Telegram request failed", method);
    return { retryAfter: 5 };
  }
}
