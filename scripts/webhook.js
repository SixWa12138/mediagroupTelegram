import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { configError, registerWebhook } from "../src/register.js";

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
const configIssue = configError(config);
if (configIssue) fail(configIssue);
for (const key of ["BOT_TOKEN", "WEBHOOK_SECRET"]) {
  if (process.env[key] !== undefined && process.env[key] !== config[key]) {
    fail(`环境变量 ${key} 和 .dev.vars 中的值冲突，请清除该环境变量后重试。`);
  }
}
if (checkOnly) {
  console.log("本地配置检查通过。");
  process.exit(0);
}

try {
  await registerWebhook(config, base.origin + "/webhook");
} catch (error) {
  fail(error.message);
}
console.log("菜单已设置，Webhook 配置已核对。请私聊机器人发送 /start 测试。");
