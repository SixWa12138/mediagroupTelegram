# Telegram 消息合并助手 · Cloudflare Workers

私聊机器人，发送「开始」，依次发照片、视频、音频或文档，再发「结束」。Worker 把照片和视频按原顺序组成相册，随后逐条复制音频和文档。交互参考 [z-mio/media-group-bot 的 06b8858 版本](https://github.com/z-mio/media-group-bot/tree/06b88584f0e637757578d4dd599a0e062857e13b)。

## 通过 Cloudflare Git 部署（全程网页操作）

1. 在 Cloudflare 的 **Workers & Pages** 中创建 Worker，连接 GitHub，选择 `SixWa12138/mediagroupTelegram`。按下表填写并部署。

   | 设置 | 值 |
   | --- | --- |
   | Worker 名称 | `mediagrouptelegram`，与 `wrangler.toml` 一致 |
   | 生产分支 | `main` |
   | 根目录 | 仓库根目录 |
   | 构建命令 | 留空 |
   | 部署命令 | `npx wrangler deploy` |

2. 打开该 Worker 的 **Settings → Variables and Secrets**，添加两个运行时 **Secret**，然后保存并部署。

   | 名称 | 值 |
   | --- | --- |
   | `BOT_TOKEN` | 完整的机器人令牌，可从 [BotFather](https://t.me/BotFather) 获取 |
   | `WEBHOOK_SECRET` | 用密码管理器生成并保存一串至少 32 位的随机英文字母和数字，下一步还要用到 |

3. 如果同一机器人仍在旧服务器运行，先停掉旧进程。在浏览器打开自己的 **生产 HTTPS 根地址**，例如 `https://mediagrouptelegram.example.workers.dev`，避免使用预览域名。页面会根据当前域名自动显示以 `/webhook` 结尾的回调地址。核对地址，输入上一步保存的 `WEBHOOK_SECRET`，点击「注册 Webhook」。注册会替换旧 Webhook，并保留待处理的更新。
4. 页面提示成功后，在 Telegram 私聊机器人，发 `/start` 查看键盘，点「开始」，分开发一张照片和一段视频，再点「结束」。应收到一个包含两项的相册。

后续推送到 `main` 会自动部署，无需重复注册。如果更换机器人令牌、Webhook 密钥或生产域名，请等新配置生效，再按第 3、4 步重新注册并测试。

## 本地 CLI 部署（可选）

准备 Cloudflare 账号、Node.js 22.19 或更高版本，以及由 [BotFather](https://t.me/BotFather) 签发的机器人令牌。Workers 免费计划支持本项目使用的 SQLite Durable Objects，额度按账号计算。[Cloudflare 计费说明](https://developers.cloudflare.com/durable-objects/platform/pricing/)

1. 在项目根目录运行以下命令。最后一条会生成一串随机字符。

   ```sh
   npm ci
   cp .dev.vars.example .dev.vars
   node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
   ```

2. 用编辑器打开 `.dev.vars`。把 BotFather 令牌填到 `BOT_TOKEN=` 后面，把刚生成的随机串填到 `WEBHOOK_SECRET=` 后面。文件只放这两项，并保存在本地。部署脚本会把文件中的每一项上传为 Cloudflare Secret。使用多个机器人时，请为每个机器人单独部署一个 Worker，在 `wrangler.toml` 中设置不同的 `name`。

3. 登录 Cloudflare 并部署。Wrangler 会按 `wrangler.toml` 的配置创建并绑定 Durable Object。若账号首次启用 workers.dev，请按提示设置子域名。

   ```sh
   npx wrangler login
   npm run deploy
   ```

4. 如果同一个令牌已在运行旧机器人，先停掉旧进程。将下面的示例地址替换成部署输出中的完整 HTTPS 根地址，执行一次。脚本会加上 `/webhook`，设置中文菜单、注册回调并向 Telegram 回查配置。注册会替换该机器人的旧 Webhook，并保留待处理的更新。

   ```sh
   npm run webhook -- https://mediagrouptelegram.example.workers.dev
   ```

5. 按上方网页部署的第 4 步测试相册。再试一张照片和一个文档，应依次收到照片和文档。

修改代码后重新执行 `npm run deploy`。更换令牌或 Webhook 密钥时，先更新 `.dev.vars` 并执行 `npm run deploy`，再执行第 4 步。域名变更后，用新地址重新执行第 4 步。

排查时可运行 `npx wrangler tail` 查看实时日志。

## 使用边界

- 仅处理私聊。`/start` 和 `/help` 显示帮助。点「开始」会清空当前正在收集的内容。每批 2–100 件，数量不足时可继续发，再点「结束」。请在 24 小时内完成。
- 照片和视频每个相册 2–10 件，11 件拆为 9 + 2。混合发送时只有一件照片或视频就单发。图视频沿用原项目的做法省略说明文字。音频和文档通过 `copyMessage` 复制，请保留原消息直到发送完成。[Telegram 相册接口](https://core.telegram.org/bots/api#sendmediagroup)
- 原版通过 MTProto 回读聊天记录。这个版本通过 Telegram Bot API 接收 Webhook 更新，从「开始」起按聊天保存消息编号、媒体标识和必要的元数据。文件留在 Telegram。成功提交一批后，收集记录会转为待发送任务，发送完毕清除任务。空闲会话定时清理。
- 注册 Webhook 时会设置单连接来降低乱序概率。Worker 按消息编号去重，Durable Object 在后台逐项发送，遇到限流或临时故障时最多重试 3 次。如果 Telegram 已发送成功但响应丢失，重试可能重复发出该项。

## 本地验证

`npm test` 使用本地 Workers 运行时模拟收发，包含媒体分组与 Webhook 测试。`npm run check` 执行 Wrangler 部署预检。填好配置后，可用 `npm run deploy -- --dry-run` 验证正式部署使用的配置加载与打包流程。
