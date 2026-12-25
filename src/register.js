export function configError({ BOT_TOKEN, WEBHOOK_SECRET }) {
  if (typeof BOT_TOKEN !== "string" || !/^[0-9]+:[A-Za-z0-9_-]+$/.test(BOT_TOKEN)) {
    return "请将 BOT_TOKEN 设置为 BotFather 提供的完整令牌。";
  }
  if (typeof WEBHOOK_SECRET !== "string" || !/^[A-Za-z0-9_-]{1,256}$/.test(WEBHOOK_SECRET)) {
    return "WEBHOOK_SECRET 须为 1–256 位英文字母、数字、下划线或连字符。";
  }
  return null;
}

async function telegram(token, method, body = {}) {
  let response;
  try {
    response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      redirect: "manual",
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    // 请求地址含有令牌，不能透传底层异常或 Telegram 响应内容。
    throw new Error(`Telegram ${method} 连接失败，请稍后重试。`);
  }

  const data = response.ok ? await response.json().catch(() => null) : null;
  if (response.status === 401 || data?.error_code === 401) {
    throw new Error(`Telegram ${method} 认证失败（401），请检查 BOT_TOKEN。`);
  }
  if (!response.ok) {
    throw new Error(`Telegram ${method} 失败（HTTP ${response.status}）。`);
  }
  if (!data?.ok || !data.result) {
    throw new Error(`Telegram ${method} 未返回成功结果，请检查配置后重试。`);
  }
  return data.result;
}

export async function registerWebhook({ BOT_TOKEN, WEBHOOK_SECRET }, url) {
  const error = configError({ BOT_TOKEN, WEBHOOK_SECRET });
  if (error) throw new Error(error);

  await telegram(BOT_TOKEN, "setMyCommands", {
    commands: [
      { command: "start", description: "开始" },
      { command: "help", description: "帮助" },
    ],
  });
  await telegram(BOT_TOKEN, "setWebhook", {
    url,
    secret_token: WEBHOOK_SECRET,
    max_connections: 1,
    allowed_updates: ["message"],
    drop_pending_updates: false,
  });
  const info = await telegram(BOT_TOKEN, "getWebhookInfo");
  if (
    info.url !== url || info.max_connections !== 1 ||
    info.allowed_updates?.length !== 1 || info.allowed_updates[0] !== "message"
  ) {
    throw new Error("Telegram getWebhookInfo 校验失败，请核对机器人和部署地址后重试。");
  }
}
