"""Build a static research notebook using only the Python standard library."""
from pathlib import Path
from datetime import date
from html import escape
from urllib.parse import quote, urlsplit
import json
import os
import re
import shutil
import hashlib

ROOT = Path(__file__).resolve().parent
OUT = ROOT / '_site'
CONFIG = json.loads((ROOT / 'site.json').read_text(encoding='utf-8'))
REPO = os.environ.get('SITE_REPOSITORY', CONFIG.get('repository', '')).strip()
if REPO and not re.fullmatch(r'[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+', REPO):
    raise ValueError('repository must be owner/repository')
GITHUB = f'https://github.com/{REPO}' if REPO else ''
DISCUSS = f'{GITHUB}/discussions' if REPO else 'guide.html#discussions'
NEW_QA = f'{GITHUB}/new/main' if REPO else 'guide.html#new-qa'
STATUS = ['方案说明', '待讨论', '待验证', '已有证据']


def e(value):
    return escape(str(value), quote=True)


def safe_url(value):
    parts = urlsplit(value)
    if parts.scheme not in ('', 'http', 'https') or value.startswith('//'):
        raise ValueError(f'Unsupported URL: {value}')
    return e(value)


def inline(value):
    pieces = re.split(r'(\*\*.+?\*\*|`[^`]+`|\[[^\]]+\]\([^\s)]+\))', value)
    rendered = []
    for piece in pieces:
        if piece.startswith('**') and piece.endswith('**'):
            rendered.append('<strong>' + inline(piece[2:-2]) + '</strong>')
        elif piece.startswith('`') and piece.endswith('`'):
            rendered.append('<code>' + e(piece[1:-1]) + '</code>')
        elif match := re.fullmatch(r'\[([^\]]+)\]\(([^\s)]+)\)', piece):
            label, href = match.groups()
            rendered.append(f'<a href="{safe_url(href)}">{e(label)}</a>')
        else:
            rendered.append(e(piece))
    return ''.join(rendered)


def markdown(body):
    """Supported: headings, paragraphs, unordered lists, bold, code and links."""
    result, para = [], []
    in_list = False

    def flush():
        if para:
            result.append('<p>' + inline(' '.join(para)) + '</p>')
            para.clear()

    for line in body.splitlines() + ['']:
        line = line.strip()
        if not line:
            flush()
            if in_list:
                result.append('</ul>')
                in_list = False
        elif line.startswith('- '):
            flush()
            if not in_list:
                result.append('<ul>')
                in_list = True
            result.append('<li>' + inline(line[2:]) + '</li>')
        elif match := re.match(r'^(#{2,4})\s+(.+)$', line):
            flush()
            if in_list:
                result.append('</ul>')
                in_list = False
            n = len(match[1])
            result.append(f'<h{n}>' + inline(match[2]) + f'</h{n}>')
        else:
            if in_list:
                result.append('</ul>')
                in_list = False
            para.append(line)
    return '\n'.join(result)


def load_questions():
    questions, seen = [], set()
    for path in sorted(ROOT.glob('QA-[0-9]*.md')):
        text = path.read_text(encoding='utf-8-sig').replace('\r\n', '\n')
        if not text.startswith('---\n') or '\n---\n' not in text[4:]:
            raise ValueError(f'{path.name}: front matter is required')
        front, body = text[4:].split('\n---\n', 1)
        meta = {}
        for row in front.splitlines():
            key, value = row.split(':', 1)
            meta[key.strip()] = value.strip()
        for key in ('id', 'title', 'status', 'level', 'date', 'source'):
            if not meta.get(key):
                raise ValueError(f'{path.name}: missing {key}')
        if not re.fullmatch(r'QA-\d{3,}', meta['id']) or meta['id'] in seen:
            raise ValueError(f'{path.name}: invalid/duplicate ID')
        if path.stem != meta['id'] or meta['status'] not in STATUS:
            raise ValueError(f'{path.name}: filename/status mismatch')
        date.fromisoformat(meta['date'])
        levels = meta['level'].split(',')
        if not set(levels) <= {'L0', 'L1', 'L2', 'L3', 'L3-A', 'L3-B', 'Pilot', '写作'}:
            raise ValueError(f'{path.name}: unknown level')
        seen.add(meta['id'])
        meta['html'] = markdown(body)
        meta['body'] = re.sub(r'^### 当前回答\s*\n+', '', body.strip())
        raw = path.read_bytes()
        meta['sha'] = hashlib.sha1(f'blob {len(raw)}\0'.encode() + raw).hexdigest()
        meta['filename'] = path.name
        questions.append(meta)
    return questions


def pill(value):
    kind = ' pending' if value in ('待验证', '待讨论') else ''
    return f'<span class="pill{kind}">{e(value)}</span>'


def page(title, current, content, description=''):
    nav = [('index.html', '研究首页'), ('blueprint.html', '研究蓝图'), ('qa.html', 'Q&A'),
           ('pending.html', '待验证/确认'), ('guide.html', '维护说明')]
    links = ''.join(f'<a href="{href}"' + (' aria-current="page"' if href == current else '') + f'>{label}</a>' for href, label in nav)
    repo_link = f'<a href="{e(GITHUB)}">GitHub 仓库</a>' if GITHUB else '<span>本地预览 · GitHub 连接待配置</span>'
    editor_assets = '<link rel="stylesheet" href="assets/qa-editor.css"><script src="assets/qa-editor.js" defer></script>' if current == 'qa.html' else ''
    return f'''<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="{e(description or CONFIG['subtitle'])}">
<title>{e(title)} · Rethinking RSI</title><link rel="stylesheet" href="assets/site.css"><script src="assets/site.js" defer></script>{editor_assets}</head>
<body><a class="skip" href="#main">跳到正文</a><header class="top"><div class="top-inner"><a class="brand" href="index.html">Rethinking RSI<small>RESEARCH NOTEBOOK</small></a><nav class="nav" aria-label="网站导航">{links}</nav></div></header>
<main id="main">{content}</main><footer class="footer"><span>Rethinking RSI · 持续记录问题、证据与方案变化</span><span>{repo_link} · <a href="{e(DISCUSS)}">参与讨论</a></span></footer></body></html>'''


def hero(kicker, title, desc, actions=''):
    return f'<section class="hero"><div class="eyebrow">{e(kicker)}</div><h1>{e(title)}</h1><p class="lead">{desc}</p>{actions}</section>'


def action(href, label, primary=False):
    return f'<a class="button{" primary" if primary else ""}" href="{safe_url(href)}">{e(label)}</a>'


def build():
    OUT.mkdir(exist_ok=True)
    (OUT / 'assets').mkdir(exist_ok=True)
    for asset in ('site.css', 'site.js', 'qa-editor.css', 'qa-editor.js'):
        shutil.copyfile(ROOT / asset, OUT / 'assets' / asset)
    qa = load_questions()
    pending = json.loads((ROOT / 'pending.json').read_text(encoding='utf-8'))
    updated = max([q['date'] for q in qa] + [CONFIG['updated']])

    home = hero('Evolution dynamics / Generalization / Model generations', '从终局分数，走向可解释的进化过程。',
        '围绕 L0–L3 评估框架，集中保存研究蓝图、组会问题与证据进展。让每次讨论都能回到具体章节，让写作时的论点有记录可查。',
        '<div class="actions">' + action('blueprint.html', '阅读完整蓝图', True) + action('qa.html', '查看组会 Q&A') + action(DISCUSS, '提问与讨论') + '</div>')
    home += f'<div class="meta"><span>内容更新：{e(updated)}</span><span>{len(qa)} 条问答</span><span>{len(pending)} 项待推进问题</span>{pill("方案与假设持续更新")}</div>'
    home += '<div class="note"><strong>当前研究主线：</strong>一阶速度与二阶加速度是测量重点。L0 复用原生任务表现：总体 K=1 / 已有能力分组 K&gt;1；L3 检验换任务、换反馈与换基模后的收益边界。蓝图中的预绘数值仍为示意。</div>'
    home += '<section class="section"><div class="section-head"><h2>从这里进入研究</h2></div><div class="grid">'
    for n, title, desc, href in [
        ('01 / BLUEPRINT', '完整研究蓝图', '保留六章结构、框架图与实验计划。组会汇报时可以直接定位到相关章节。', 'blueprint.html'),
        ('02 / QUESTIONS', '问题与当前回答', '记录为什么这样设计、有哪些不同观点，以及当前回答还需要什么证据。', 'qa.html'),
        ('03 / EVIDENCE', '待验证/确认', '把解释假设转为可检查的问题，避免把预绘图或讨论意见当作实验结论。', 'pending.html')]:
        home += f'<a class="card card-link" href="{href}"><div class="index">{n}</div><h2>{title}</h2><p>{desc}</p><span class="more">进入查看 →</span></a>'
    home += '</div></section><section class="section"><div class="section-head"><h2>最近记录的问题</h2><a href="qa.html">全部问答 →</a></div><div class="grid">'
    for q in qa[:3]:
        home += f'<a class="card card-link" href="qa.html#{e(q["id"])}"><div class="meta"><span>{e(q["id"])}</span>{pill(q["status"])}</div><h3>{e(q["title"])}</h3><p>{e(q["level"].replace(",", " / "))}</p><span class="more">查看回答与证据需求 →</span></a>'
    home += '</div></section><section class="section"><div class="section-head"><h2>每次组会之后</h2><a href="guide.html">维护方法 →</a></div><div class="flow"><span>提出问题</span><i>→</i><span>保存原讨论</span><i>→</i><span>整理 Q&A</span><i>→</i><span>补充证据 / 更新蓝图</span></div></section>'
    write('index.html', page('研究首页', 'index.html', home))

    qa_body = hero('Questions / Answers / Evidence', 'Q&A',
        '回答记录当前理解；“方案说明”不等于实测证据，也不自动代表导师或学长已批准。每条问答都有固定链接，可在组会、讨论与论文笔记中引用。',
        '<div class="actions"><button class="button primary" type="button" id="qa-add">添加问题</button><button class="button" type="button" id="qa-refresh">刷新共享内容</button>' + action(DISCUSS, '讨论与补充') + '</div>')
    qa_body += '<div class="qa-account-row"><span>任何人都可直接提问；正式回答由维护者更新。</span><button class="button" id="qa-login" type="button">维护者登录</button><span id="qa-account"></span><button class="text-button" id="qa-logout" type="button" hidden>退出编辑登录</button></div><p class="qa-service-status" id="qa-service-status" role="status" aria-live="polite"></p>'
    levels = sorted({x for q in qa for x in q['level'].split(',')})
    qa_body += '<div class="toolbar"><div class="field search"><label for="qa-search">搜索问题与回答</label><input id="qa-search" type="search" placeholder="例如：能力地图、总分、换基模"></div><div class="field"><label for="qa-level">关联层级</label><select id="qa-level"><option value="">全部层级</option>' + ''.join(f'<option>{e(x)}</option>' for x in levels) + '</select></div><div class="field"><label for="qa-status">记录状态</label><select id="qa-status"><option value="">全部状态</option>' + ''.join(f'<option>{e(x)}</option>' for x in STATUS) + '</select></div></div>'
    qa_body += '<div class="section-head"><p id="qa-count" class="count" role="status" aria-live="polite"></p><div><button class="text-button" id="expand-all">展开全部</button> · <button class="text-button" id="collapse-all">收起全部</button></div></div><div id="qa-empty" class="empty" hidden>没有匹配的问答，请调整搜索或筛选条件。</div>'
    qa_body += '<div id="qa-list">'
    for q in qa:
        thread = q.get('discussion') or DISCUSS
        edit = f'{GITHUB}/edit/main/{quote(q["filename"])}' if REPO else 'guide.html#new-qa'
        qa_body += f'''<details class="qa" id="{e(q['id'])}" data-qa data-level="{e(q['level'])}" data-status="{e(q['status'])}" open>
<summary><div class="row"><div><div class="meta"><span>{e(q['id'])}</span>{pill(q['status'])}<span>{e(q['level'].replace(',', ' / '))}</span></div><h2>{e(q['title'])}</h2></div><span class="toggle" aria-hidden="true">+</span></div></summary>
<div class="answer">{q['html']}
<div class="qa-footer"><button class="text-button" data-edit-qa="{e(q['id'])}">编辑问题与答案</button><button class="text-button" data-copy="{e(q['id'])}">复制本条链接</button><span class="inline-status" role="status" aria-live="polite"></span></div></div></details>'''
    qa_body += '</div>' + editor_dialog()
    api_url = CONFIG.get('editor_api_url', '').rstrip('/')
    if api_url and (urlsplit(api_url).scheme != 'https' or urlsplit(api_url).path not in ('', '/')):
        raise ValueError('editor_api_url must be an HTTPS origin')
    bootstrap = {'apiUrl': api_url, 'questions': [{k: q[k] for k in ('id', 'title', 'status', 'body', 'sha')} | {'levels': q['level'].split(',')} for q in qa]}
    write('questions.json', json.dumps({'questions': bootstrap['questions']}, ensure_ascii=False))
    qa_body += '<script type="application/json" id="qa-bootstrap">' + json.dumps(bootstrap, ensure_ascii=False).replace('<', '\\u003c') + '</script>'
    write('qa.html', page('Q&A', 'qa.html', qa_body))

    pending_body = hero('Open questions / Next evidence', '待验证/确认',
        '集中记录 Benchmark 选型、指标公式、代表性 RSI 方法与改进实验四项待确认事项。',
        '<div class="actions">' + action('blueprint.html', '查看研究蓝图', True) + action(DISCUSS, '讨论与补充') + '</div>')
    pending_body += '<div class="grid two">'
    for p in pending:
        pending_body += f'<article class="card" id="{e(p["id"])}"><div class="meta"><span>{e(p["id"])} · {e(p["level"])}</span>{pill(p["status"])}</div><h2>{e(p["title"])}</h2><p>{e(p["question"])}</p><p><strong>待确认内容：</strong>{e(p["evidence"])}</p><p><strong>最终需要确定：</strong>{e(p["outcome"])}</p><a href="{safe_url(p["link"])}">查看关联记录 →</a></article>'
    pending_body += '</div>'
    write('pending.html', page('待验证/确认', 'pending.html', pending_body))

    (OUT / 'changelog.html').unlink(missing_ok=True)

    source = (ROOT / 'blueprint.html').read_text(encoding='utf-8-sig')
    bar = f'<div style="padding:10px 22px;background:#e6efe9;color:#205d46;font:13px/1.7 sans-serif;display:flex;gap:20px;flex-wrap:wrap"><a href="index.html" style="color:inherit">← 研究首页</a><a href="qa.html" style="color:inherit">组会 Q&A</a><a href="pending.html" style="color:inherit">待验证/确认</a><a href="{e(DISCUSS)}" style="color:inherit">提问与讨论</a></div>'
    assert source.count('<body>') == 1
    published_blueprint = source.replace('<body>', '<body>\n' + bar, 1)
    assert published_blueprint.replace('<body>\n' + bar, '<body>', 1) == source
    write('blueprint.html', published_blueprint)
    build_guide()
    write('.nojekyll', '')
    print(f'Built {len(list(OUT.glob("*.html")))} pages, {len(qa)} Q&As. Repository: {REPO or "not connected"}')


def write(name, content):
    (OUT / name).write_text(content, encoding='utf-8')


def editor_dialog():
    levels = ''.join(f'<label><input type="checkbox" name="level" value="{e(x)}">{e(x)}</label>' for x in ('L0','L1','L2','L3','L3-A','L3-B','Pilot','写作'))
    options = ''.join(f'<option>{e(x)}</option>' for x in STATUS)
    return f'''<dialog class="qa-editor" id="qa-editor" aria-labelledby="qa-editor-title"><form id="qa-form">
<h2 id="qa-editor-title">添加问题</h2><div class="editor-auth"><span id="qa-form-auth"></span><button class="text-button" id="qa-form-login" type="button">登录 GitHub</button></div>
<div class="editor-field"><label for="qa-title-input">问题</label><input type="text" id="qa-title-input" name="title" maxlength="240" required placeholder="填写你想讨论的问题"></div>
<div class="editor-field"><label for="qa-details-input">问题补充（选填）</label><textarea id="qa-details-input" name="details" maxlength="5000" placeholder="补充提问背景或你想进一步讨论的内容。"></textarea></div><input type="text" name="website" tabindex="-1" autocomplete="off" hidden>
<div class="editor-field" id="qa-answer-field"><label for="qa-answer-input">正式回答</label><textarea id="qa-answer-input" name="body"></textarea><p class="editor-hint">可使用段落、列表、加粗与链接。</p></div>
<button class="text-button" type="button" id="qa-show-preview">预览回答</button><div class="preview answer" id="qa-preview" hidden></div>
<fieldset><legend>关联层级</legend><div class="qa-level-checks">{levels}</div></fieldset>
<div class="editor-field" id="qa-state-field"><label for="qa-state-input">记录状态</label><select id="qa-state-input" name="status">{options}</select></div>
<p class="editor-message" id="qa-form-status" role="status" aria-live="polite"></p>
<div class="editor-footer"><button class="button" id="qa-cancel" type="button">取消</button><button class="button primary" id="qa-save" type="submit">保存</button></div>
</form></dialog>'''


def build_guide():
    guide = hero('A small guide / No frontend setup required', '以后怎么更新这个网站。',
        '蓝图与页面保存在 GitHub；在线问题与正式回答保存在共享存储。任何人都可提问，正式回答由维护者更新。')
    guide += f'''<div class="prose">
<h2 id="discussions">1. 记录组会讨论</h2>
<p>在仓库 Settings → General → Features 中启用 Discussions，保留 Q&amp;A 分类。每个问题开一条讨论，回复中补充不同观点、实验结果与参考材料，再把原讨论链接填写到对应问答的 discussion 字段。</p>
<p><a href="{e(DISCUSS)}">进入讨论区</a>。如果尚未发布或未启用 Discussions，请先完成 GitHub 连接与设置。提问和回复使用 GitHub 账号；阅读已发布网页无需 GitHub 账号。</p>
<h2 id="new-qa">2. 新增一条正式 Q&amp;A</h2>
<ol><li>进入 Q&amp;A 页面，点击“添加问题”，无需登录。</li>
<li>填写问题、可选的补充说明与关联层级。</li>
<li>点击“提交问题”。问题保存后对所有访客可见，其他人刷新即可查看。</li></ol>
<p>如果页面提示共享编辑服务尚未连接，需要先完成保存服务配置。</p>
<p>正式回答与已有问题只能由维护者修改。维护者使用 GitHub 登录，并须拥有仓库写入权限；普通提问者不需要 GitHub 账号。</p>
<div class="note"><strong>支持的简单格式：</strong>三级标题、段落、以 <code>- </code> 开头的列表、<code>**加粗**</code>、反引号代码，以及 <code>[文字](链接)</code>。每条记录独立一个 Markdown 文件。</div>
<h3>状态怎么选</h3><div class="table-scroll"><table><thead><tr><th>状态</th><th>含义</th></tr></thead><tbody>
<tr><td>方案说明</td><td>描述目前采用的设计，不等同于经过实验证实，也不自动代表已获得学长批准。</td></tr>
<tr><td>待讨论</td><td>存在不同意见，当前尚未形成明确回答。</td></tr>
<tr><td>待验证</td><td>已有解释或假设，但需要实验或文献支持。</td></tr>
<tr><td>已有证据</td><td>已有可查看的证据；应在正文注明来源、适用范围与局限。</td></tr>
</tbody></table></div>
<h2>3. 修改现有回答与补充批注</h2>
<p>维护者登录后，在每条问答底部点击“编辑问题与答案”，修改后保存。若其他人已修改同一条问答，网页会阻止覆盖并保留草稿。可先复制草稿，关闭编辑框并刷新共享内容，再合并修改。临时讨论仍可放在 Discussions。</p>
<p>在线问答保存在 Cloudflare 持久化存储，刷新页面或退出登录不会删除。原有八条问答作为初始内容保留。在线修改不会自动回写仓库中的 Markdown 文件；整理或备份时，可读取共享服务的 <code>/api/questions</code> 获取完整问答。</p>
<h2>4. 更新蓝图与待验证问题</h2>
<ul><li><code>blueprint.html</code>：研究蓝图原文。可以把更新后的 HTML 替换进仓库；构建时只在顶部增加返回与讨论入口。</li>
<li><code>pending.json</code>：待推进问题列表。保留现有字段格式。</li>
</ul>
<h2>5. 本地预览与发布</h2>
<p>在此文件夹运行 <code>python build.py</code>，再运行 <code>python -m http.server 8765 --directory _site</code>，访问 <code>http://localhost:8765</code>。构建无第三方依赖。</p>
<p>首次发布时，在仓库 Settings → Pages 中把 Source 设为 GitHub Actions。自动部署读取实际仓库地址，生成讨论与编辑链接。网站默认公开；只有经访问控制的平台才能限制为组内阅读。</p>
<p><a href="https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site">GitHub Pages 官方说明</a> · <a href="https://docs.github.com/en/discussions/quickstart">GitHub Discussions 官方说明</a></p>
</div>'''
    write('guide.html', page('维护说明', 'guide.html', guide))


if __name__ == '__main__':
    build()
