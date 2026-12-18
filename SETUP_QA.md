# 网页共享问答的部署

现有 GitHub Pages 地址不变。Cloudflare Worker 负责 GitHub 登录、权限检查与文件写入；问答仍保存在 `shuping126/rethinking-rsi`，Pages 工作流负责重新发布。

## 1. Cloudflare

使用 Workers Free 方案，不购买域名或开启收费套餐。
创建名为 `rethinking-rsi-qa` 的 Worker。入口文件是 `qa-api.mjs`，配置见 `wrangler.jsonc`。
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

Secret（敏感变量，不提交到仓库）：

- `GITHUB_CLIENT_SECRET`：GitHub App 的 Client secret。
- `SESSION_SECRET`：至少 32 字符的随机字符串，用于加密短期登录凭据。

不要把这些 Secret 写入 `site.json`、HTML、JS 或 GitHub 仓库。后台仅向浏览器发送一个小时以内有效的加密会话，GitHub 原始令牌不发给前端。

## 4. 连接前端

在 `site.json` 增加 `editor_api_url`，值为实际 Worker 的 HTTPS origin，不带 `/api` 等路径。
提交 `build.py`、`site.js`、`qa-editor.js`、`qa-editor.css` 和 `site.json`，由 Pages 工作流发布。
此前待发布的 `blueprint.html` 和 `pending.json` 也应一起提交，以保留已完成的 Pending 调整。

## 5. 验收

- 匿名用户能阅读共享问答，但不能写入。
- 无权限 GitHub 用户不能保存；仓库可写成员登录后能新增问题、填写回答、修改答案。
- 保存后 API 返回新的 GitHub blob SHA；新浏览器可读取同一记录。
- 同时编辑的旧版本提交返回 409，保留草稿，不覆盖他人修改。
- 刷新页面不会删除记录；退出编辑登录不影响公开阅读。
- 页面中不再显示记录日期和来源。
- 检查实际 Pages 发布成功，且没有暴露后台密钥。

本地后端验证：`node --test qa-api.test.mjs`。这使用隔离的 GitHub 模拟接口，不写入实际仓库；不能代替部署后的授权与共享保存验收。
