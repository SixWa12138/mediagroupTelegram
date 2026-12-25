import { configError, registerWebhook } from "./register.js";

function result(status, error) {
  return Response.json(error ? { ok: false, error } : { ok: true }, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function setupWebhook(request, env, url) {
  if (request.method !== "POST") return result(405, "请从首页点击「注册 Webhook」。");
  if (url.protocol !== "https:" || request.headers.get("Origin") !== url.origin) {
    return result(403, "请在 Worker 的生产 HTTPS 地址打开首页后重试。");
  }

  const issue = configError(env);
  if (issue) return result(503, "请在 Cloudflare 的「变量和机密」中检查配置。" + issue);

  const encoder = new TextEncoder();
  const supplied = encoder.encode(request.headers.get("X-Setup-Secret") ?? "");
  const expected = encoder.encode(env.WEBHOOK_SECRET);
  if (supplied.length !== expected.length || !crypto.subtle.timingSafeEqual(supplied, expected)) {
    return result(403, "密钥不匹配，请输入这个 Worker 的 WEBHOOK_SECRET。");
  }

  try {
    // Derive the destination from the Worker serving this request.
    await registerWebhook(env, url.origin + "/webhook");
    return result(200);
  } catch (error) {
    return result(502, error.message);
  }
}

export function setupPage() {
  const nonce = crypto.randomUUID();
  const html = `<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>注册 Webhook · Telegram 消息合并助手</title>
<style nonce="${nonce}">
  * { box-sizing: border-box }
  body {
    margin: 0; min-height: 100vh; min-height: 100svh; display: grid; place-items: center;
    padding: 20px; color: #142f47; background: #edf5fb;
    font: 15px/1.65 Inter, system-ui, "PingFang SC", "Microsoft YaHei", sans-serif;
  }
  main {
    width: min(100%, 500px); min-width: 0; padding: clamp(22px, 6vw, 40px);
    border: 1px solid #dae7f1; border-radius: 22px; background: white;
    box-shadow: 0 14px 48px #17456d10;
  }
  header { display: flex; align-items: center; gap: 10px; font-weight: 600 }
  .icon { width: 34px; height: 34px; border-radius: 50%; background: #138bce }
  .icon::before {
    content: ""; display: block; width: 100%; height: 100%; background: white;
    clip-path: polygon(15% 47%, 79% 22%, 68% 77%, 43% 59%, 67% 35%, 35% 55%);
  }
  h1 { margin: 24px 0 6px; font-size: 27px; line-height: 1.3 }
  p { margin: 0; color: #536a7e }
  code {
    display: block; margin: 14px 0 22px; padding: 12px 14px; border-radius: 10px;
    font: 14px/1.6 "IBM Plex Mono", monospace; background: #f1f6fa; overflow-wrap: anywhere;
  }
  label { font-size: 14px; font-weight: 600 }
  input, button { font: inherit; width: 100%; padding: 11px 14px; border-radius: 10px }
  input { margin: 7px 0 16px; font-size: 16px; border: 1px solid #afc4d5; color: inherit }
  button { background: #096fae; color: white; border: 0; font-weight: 600; cursor: pointer }
  button:enabled:hover { background: #075b90 }
  button:disabled { opacity: .65; cursor: default }
  :focus-visible { outline: 3px solid #8ccff6; outline-offset: 2px }
  #message:not(:empty) { margin-top: 16px; color: #ab362c; overflow-wrap: anywhere }
  #message.success { color: #097052 }
</style>
<main>
  <header><span class="icon" aria-hidden="true"></span>Telegram 消息合并助手</header>
  <h1>注册 Webhook</h1>
  <p>注册后，Telegram 会把机器人的新消息发到以下地址。请确认这是你的生产域名。</p>
  <code id="address"></code>
  <form method="post" autocomplete="off">
    <label for="secret">WEBHOOK_SECRET</label>
    <input id="secret" type="password" required maxlength="256" placeholder="输入在 Cloudflare 设置的密钥" autocomplete="off" spellcheck="false">
    <button type="submit" disabled>注册 Webhook</button>
  </form>
  <p id="message" role="status" aria-live="polite"></p>
  <noscript>请启用 JavaScript 后刷新页面。</noscript>
</main>
<script nonce="${nonce}">
  const form = document.querySelector("form");
  const button = form.querySelector("button");
  const secret = document.getElementById("secret");
  const message = document.getElementById("message");
  document.getElementById("address").textContent = location.origin + "/webhook";
  if (location.protocol === "https:") {
    button.disabled = false;
  } else {
    secret.disabled = true;
    message.textContent = "请使用 Worker 的 HTTPS 生产域名打开页面。";
  }

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (button.disabled) return;
    const value = secret.value.trim();
    secret.value = "";
    if (!/^[A-Za-z0-9_-]{1,256}$/.test(value)) {
      message.textContent = "密钥只能包含英文字母、数字、下划线或连字符。";
      secret.focus();
      return;
    }
    button.disabled = true;
    button.textContent = "正在注册并核对…";
    message.textContent = "";
    try {
      const response = await fetch("/setup", {
        method: "POST", redirect: "error", headers: { "X-Setup-Secret": value },
      });
      const data = await response.json();
      if (!response.ok || !data.ok) {
        message.textContent = data.error || "注册失败，请稍后重试。";
        secret.focus();
        return;
      }
      form.hidden = true;
      message.className = "success";
      message.textContent = "Webhook 注册成功，菜单已设置。请在 Telegram 私聊机器人，发送 /start 测试。";
    } catch {
      message.textContent = "暂时无法确认注册结果，请检查网络后重试。";
    } finally {
      button.disabled = false;
      button.textContent = "注册 Webhook";
    }
  });
</script>
</html>`;
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      "Referrer-Policy": "same-origin",
    },
  });
}
