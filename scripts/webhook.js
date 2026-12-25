import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";

function fail(message) {
  console.error(message);
  process.exit(1);
}

const address = process.argv[2];
const checkOnly = address === "--check";
const base = URL.parse(address);
const validRoot = base && address.startsWith("https://") && base.href === base.origin + "/";
if (process.argv.length !== 3 || (!checkOnly && !validRoot)) {
  fail("请提供 Worker 的 HTTPS 根地址，或用 --check 检查本地配置。");
}

let config;
try {
  config = parseEnv(readFileSync(".dev.vars", "utf8"));
} catch {
  fail("无法读取 .dev.vars，请在项目根目录检查文件和配置格式。");
}
const { BOT_TOKEN, WEBHOOK_SECRET } = config;
if (!/^[0-9]+:[A-Za-z0-9_-]+$/.test(BOT_TOKEN ?? "")) {
  fail("请检查 .dev.vars 中的 BOT_TOKEN，使用 BotFather 提供的完整令牌。");
}
if (!/^[A-Za-z0-9_-]{1,256}$/.test(WEBHOOK_SECRET ?? "")) {
  fail("WEBHOOK_SECRET 须为 1–256 位英文字母、数字、下划线或连字符。");
}
for (const key of ["BOT_TOKEN", "WEBHOOK_SECRET"]) {
  if (process.env[key] !== undefined && process.env[key] !== config[key]) {
    fail(`环境变量 ${key} 和 .dev.vars 中的值冲突，请清除该环境变量后重试。`);
  }
}
if (checkOnly) {
  console.log("本地配置检查通过。");
  process.exit(0);
}

const url = base.origin + "/webhook";

async function telegram(method, body = {}) {
  try {
    const response = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) fail(`Telegram ${method} 失败（HTTP ${response.status}）。`);
    const data = await response.json();
    if (!data.ok || !data.result) fail(`Telegram ${method} 未成功，请检查配置。`);
    return data.result;
  } catch {
    // 请求地址含有令牌，避免直接输出底层异常或响应内容。
    fail(`Telegram ${method} 请求异常，请检查网络连接后重试。`);
  }
}

await telegram("setMyCommands", {
  commands: [
    { command: "start", description: "开始" },
    { command: "help", description: "帮助" },
  ],
});
await telegram("setWebhook", {
  url,
  secret_token: WEBHOOK_SECRET,
  max_connections: 1,
  allowed_updates: ["message"],
  drop_pending_updates: false,
});
const info = await telegram("getWebhookInfo");
if (
  info.url !== url || info.max_connections !== 1 ||
  info.allowed_updates?.length !== 1 || info.allowed_updates[0] !== "message"
) {
  fail("Telegram 返回的 Webhook 配置与预期不符，请核对机器人和部署地址后重试。");
}
console.log("菜单已设置，Webhook 配置已核对。请私聊机器人发送 /start 测试。");
