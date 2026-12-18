# 网页共享问答的部署

现有 GitHub Pages 地址不变。任何访客无需登录即可提出问题。Cloudflare Worker 和 SQLite Durable Object 保存在线问题与正式回答；GitHub App 登录只用于验证维护者。八条原有 Markdown 问答仅在首次初始化时导入，之后在线修改不自动回写 Markdown。

## 1. Cloudflare

使用 Workers Free 方案，不购买域名或开启收费套餐。
使用已创建的 `rethinking-rsi` Worker。入口文件是 `qa-api.mjs`，存储类为 `public-store.mjs` 中的 `QuestionStore`，绑定及 SQLite migration 见 `wrangler.jsonc`。
可直接把单文件 Worker 粘贴到 Cloudflare 在线编辑器发布；或在已登录的官方 Wrangler 中运行 `npx wrangler deploy`。
记录实际的 `https://…workers.dev` 地址。

## 2. GitHub App

在 GitHub Settings → Developer settings → GitHub Apps 新建应用：

- Homepage URL：`https://shuping126.github.io/rethinking-rsi/`
- Callback URL：实际 Worker 地址加 `/auth/callback`
- 不启用 Webhook；不要启用过期设备流或申请组织、管理等无关权限。
- Repository permissions：Contents → Read and write；Metadata 保持必需的读取。
- 安装范围：仅安装到 `shuping126/rethinking-rsi`。
- 记录 Client ID，并生成 Client secret。用户访问令牌可以保持默认过期设置；会话到期重新登录即可。

登录使用 GitHub App 的用户授权流程。用户还必须拥有仓库的 push 权限，才能修改问答；仅安装 App 不会让任意访客获得写权限。

## 3. Worker 环境变量与密钥

普通变量：

| 名称 | 值 |
| --- | --- |
| GITHUB_REPOSITORY | shuping126/rethinking-rsi |
| GITHUB_BRANCH | main |
| FRONTEND_URL | https://shuping126.github.io/rethinking-rsi/qa.html |
| GITHUB_CLIENT_ID | GitHub App 的 Client ID |

Secret（只用于维护者登录，不影响公开提问，不提交到仓库）：

- `GITHUB_CLIENT_SECRET`：GitHub App 的 Client secret。
- `SESSION_SECRET`：至少 32 字符的随机字符串，用于加密短期登录凭据。

不要把这些 Secret 写入 `site.json`、HTML、JS 或 GitHub 仓库。后台仅向浏览器发送一个小时以内有效的加密会话，GitHub 原始令牌不发给前端。

## 4. 连接前端

在 `site.json` 增加 `editor_api_url`，值为实际 Worker 的 HTTPS origin，不带 `/api` 等路径。
提交 `build.py`、`site.js`、`qa-editor.js`、`qa-editor.css` 和 `site.json`，由 Pages 工作流发布。
此前待发布的 `blueprint.html` 和 `pending.json` 也应一起提交，以保留已完成的 Pending 调整。

## 5. 验收

- 匿名用户可以提交问题和补充说明，但不能填写正式回答或修改已有记录。
- 仓库可写成员登录后能填写回答、修改已有问题与答案。
- 新浏览器可读取同一记录；在线修改使用独立版本标识，并保存在持久存储。
- 同时编辑的旧版本提交返回 409，保留草稿，不覆盖他人修改。
- 刷新页面不会删除记录；退出编辑登录不影响公开阅读。
- 页面中不再显示记录日期和来源。
- 检查实际 Pages 发布成功，且没有暴露后台密钥。

本地后端验证：`node --test qa-api.test.mjs`。这使用隔离的 GitHub 模拟接口，不写入实际仓库；不能代替部署后的授权与共享保存验收。

真实本地存储集成验证：`npm install` 后运行 `npm test`。`qa-public.test.mjs` 使用本地 SQLite Durable Object，验证匿名提交、维护者编辑、重启后保留记录、冲突保护及限流；不向线上写入测试问题。

备份：读取 `https://rethinking-rsi.a61354020.workers.dev/api/questions` 保存 JSON；所有已发布问答均在此接口。GitHub Pages 静态文件中的八条初始问答不能替代在线数据备份。在线接口暂时不可用时，网页会退回静态初始内容并显示同步失败提示。
