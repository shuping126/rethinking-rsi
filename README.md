# Rethinking RSI 研究记录网站

研究蓝图、可搜索 Q&A、待验证问题与更新记录。保留原蓝图内容，使用 GitHub Discussions 保存共享讨论。

## 发布

将本目录内容（包括 `.github`）提交到 GitHub 仓库的 `main` 分支。
在仓库 **Settings → Pages → Source** 选择 **GitHub Actions**。
工作流 `Publish research notebook` 会构建并发布 `_site`。
首次设置 Pages 后，如果工作流尚未运行，可在 Actions 中手动运行。

在 **Settings → General → Features** 启用 Discussions，保留 Q&A 分类。
网页自动根据仓库地址生成提问和在线编辑入口；无需填写令牌。

网站为公开研究网页，不提供组内访问控制。

## 修改内容

- 新增问答：复制 `content/qa/_template.md`，另存为新的 `QA-004.md` 等文件。文件名与 `id` 相同。
- 编辑已有问答：修改 `content/qa/QA-xxx.md`。
- 蓝图：修改或替换 `blueprint.html`，网页其他栏目独立维护。
- 待验证问题：`content/pending.json`。
- 更新记录：`content/changelog.json`。
- 来回讨论：GitHub Discussions；整理结论后把讨论链接填到问答 `discussion` 字段。

状态可选：`方案说明`、`待讨论`、`待验证`、`已有证据`。不要用状态代替证据，也不要把当前方案自动视为导师批准。

支持 Markdown 标题、段落、无序列表、粗体、行内代码和链接。文件中的日期使用 `YYYY-MM-DD`。

## 本地预览

需要 Python 3.10 或更新版本，无第三方依赖。

```sh
python build.py
python -m http.server 8765 --directory _site
```

打开 `http://localhost:8765`。可以直接打开 `_site/index.html`，但用本地服务器更便于验证行为。
本地未配置 GitHub 时，讨论入口指向维护说明；线上自动使用实际仓库地址。

## 文件结构

```text
blueprint.html                   原蓝图
content/qa/QA-001.md              每条问答独立维护
content/qa/_template.md           新问答模板
content/pending.json              待验证问题
content/changelog.json            更新记录
assets/                          页面样式与交互
build.py                         标准库静态构建脚本
.github/workflows/pages.yml       自动发布
_site/                           本地构建结果，不提交
```
