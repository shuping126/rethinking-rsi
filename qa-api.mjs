// Cloudflare Worker. Public questions live in durable storage; GitHub verifies maintainers.
import {publicQuestions} from './public-store.mjs';
export {QuestionStore} from './public-store.mjs';
const STATES = ['方案说明', '待讨论', '待验证', '已有证据'];
const LEVELS = ['L0', 'L1', 'L2', 'L3', 'L3-A', 'L3-B', 'Pilot', '写作'];
const enc = new TextEncoder();
const dec = new TextDecoder();
const b64 = bytes => btoa(String.fromCharCode(...bytes));
const unb64 = s => Uint8Array.from(atob(s), x => x.charCodeAt(0));
const url64 = bytes => b64(bytes).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const from64 = s => unb64(s.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - s.length % 4) % 4));
const fail = (status, message) => { throw Object.assign(new Error(message), {status}); };

export function validateQuestion(data) {
  if (!data || typeof data !== 'object') fail(400, '问答格式不正确。');
  if (typeof data.title !== 'string' || !data.title.trim() || data.title.length > 240 || /[\r\n]/.test(data.title)) fail(400, '请填写不超过 240 字的单行问题。');
  if (typeof data.body !== 'string' || enc.encode(data.body).length > 50000) fail(400, '回答过长，请控制在 50 KB 以内。');
  if (!STATES.includes(data.status)) fail(400, '请选择有效的记录状态。');
  if (!Array.isArray(data.levels) || !data.levels.length || data.levels.length > LEVELS.length || data.levels.some(x => !LEVELS.includes(x))) fail(400, '请至少选择一个关联层级。');
  return {title:data.title.trim(), body:data.body.trim(), status:data.status, levels:[...new Set(data.levels)]};
}

export function parseQuestion(text, sha) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(text);
  if (!match) throw new Error('Invalid question file');
  const meta = Object.fromEntries(match[1].split(/\r?\n/).filter(Boolean).map(line => {
    const i = line.indexOf(':'); return [line.slice(0, i).trim(), line.slice(i + 1).trim()];
  }));
  if (!/^QA-\d{3,}$/.test(meta.id)) throw new Error('Invalid question ID');
  return {id:meta.id, title:meta.title, status:meta.status, levels:(meta.level || '').split(','),
    body:match[2].trim().replace(/^### 当前回答\s*\n+/, ''), sha};
}

export function createWorker(deps = {}) {
  const requestFetch = deps.fetch || globalThis.fetch;
  const now = deps.now || (() => Date.now());
  let sharedCache = null;
  async function key(secret) {
    const digest = await crypto.subtle.digest('SHA-256', enc.encode(secret));
    return crypto.subtle.importKey('raw', digest, 'AES-GCM', false, ['encrypt', 'decrypt']);
  }
  async function seal(data, env) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM', iv}, await key(env.SESSION_SECRET), enc.encode(JSON.stringify(data))));
    return url64(new Uint8Array([...iv, ...ciphertext]));
  }
  async function open(token, env, kind) {
    try {
      const bytes = from64(token);
      const plain = await crypto.subtle.decrypt({name:'AES-GCM', iv:bytes.slice(0,12)}, await key(env.SESSION_SECRET), bytes.slice(12));
      const data = JSON.parse(dec.decode(plain));
      if (data.kind !== kind || data.exp <= now()) throw new Error('expired');
      return data;
    } catch (_) { fail(401, '登录已失效，请重新登录 GitHub。'); }
  }
  async function gh(env, path, token, options = {}) {
    const headers = {'Accept':'application/vnd.github+json', 'User-Agent':'RSI-Research-QA', ...options.headers};
    if (token) headers.Authorization = `Bearer ${token}`;
    return requestFetch(`https://api.github.com${path}`, {...options, headers});
  }
  function repo(env) { return `/repos/${env.GITHUB_REPOSITORY}`; }
  function json(data, status=200, extra={}) { return new Response(JSON.stringify(data), {status, headers:{'Content-Type':'application/json; charset=utf-8', ...extra}}); }
  async function session(request, env) {
    const auth = request.headers.get('Authorization') || '';
    if (!auth.startsWith('Bearer ')) fail(401, '请先登录 GitHub。');
    return open(auth.slice(7), env, 'session');
  }
  async function identity(s, env) {
    const userRes = await gh(env, '/user', s.access);
    if (userRes.status === 401) fail(401, 'GitHub 授权已失效，请重新登录。');
    if (!userRes.ok) fail(502, '暂时无法核对 GitHub 账户，请稍后重试。');
    const user = await userRes.json();
    const repoRes = await gh(env, repo(env), s.access);
    const info = repoRes.ok ? await repoRes.json() : {};
    return {login:user.login, avatar:user.avatar_url, canEdit:!!info.permissions?.push};
  }
  async function readQuestions(env, token, force=false) {
    if (!force && sharedCache && sharedCache.repository === env.GITHUB_REPOSITORY && sharedCache.exp > now()) return sharedCache.questions;
    const listing = await gh(env, `${repo(env)}/contents/?ref=${encodeURIComponent(env.GITHUB_BRANCH || 'main')}`, token);
    if (!token && [403,429].includes(listing.status)) {
      const published = await requestFetch(new URL('questions.json',env.FRONTEND_URL), {headers:{'Cache-Control':'no-cache'}});
      if (published.ok) {
        const data = await published.json();
        if (Array.isArray(data.questions) && data.questions.every(q=>/^QA-\d{3,}$/.test(q.id) && /^[a-f0-9]{40}$/.test(q.sha))) return data.questions;
      }
    }
    if (!listing.ok) fail(listing.status === 403 ? 429 : 502, '暂时无法读取共享问答，请稍后刷新。');
    const files = (await listing.json()).filter(f => f.type === 'file' && /^QA-\d{3,}\.md$/.test(f.name));
    // Public raw content is read without sending any user's credential to another host.
    const questions = await Promise.all(files.map(async f => {
      const rawURL = new URL(f.download_url);
      if (rawURL.origin !== 'https://raw.githubusercontent.com') fail(502, '问答文件地址无效。');
      const res = await requestFetch(rawURL.href, {headers:{'Cache-Control':'no-cache'}});
      if (!res.ok) fail(502, '部分问答读取失败，请稍后刷新。');
      const text = await res.text();
      const content = enc.encode(text);
      const prefix = enc.encode(`blob ${content.length}\0`);
      const actual = [...new Uint8Array(await crypto.subtle.digest('SHA-1', new Uint8Array([...prefix,...content])))].map(b=>b.toString(16).padStart(2,'0')).join('');
      if (actual !== f.sha) fail(409, '问答正在更新，请稍后刷新。');
      return parseQuestion(text, f.sha);
    }));
    questions.sort((a,b) => a.id.localeCompare(b.id, 'en', {numeric:true}));
    sharedCache = {repository:env.GITHUB_REPOSITORY, exp:now()+90000, questions};
    return questions;
  }
  async function route(request, env) {
    const url = new URL(request.url);
    const frontend = new URL(env.FRONTEND_URL || 'https://shuping126.github.io/rethinking-rsi/qa.html');
    if (!/^[\w.-]+\/[\w.-]+$/.test(env.GITHUB_REPOSITORY || '')) fail(503, '保存服务尚未配置仓库。');
    const origin = request.headers.get('Origin');
    if (origin && origin !== frontend.origin) fail(403, '此网页无权调用保存服务。');
    if (request.method === 'OPTIONS') return new Response(null, {status:204});
    if (url.pathname === '/health') return json({ok:true, publicQuestions:!!env.QA_STORE, configured:!!(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET && env.SESSION_SECRET?.length >= 32)});
    if(env.QA_STORE && url.pathname.startsWith('/api/questions')){
      const response=await publicQuestions(request,env,{authorize:async()=>identity(await session(request,env),env),seed:()=>readQuestions(env,null),validate:validateQuestion});
      if(response)return response;
    }
    if (url.pathname.startsWith('/auth/') || url.pathname === '/api/session' || request.method !== 'GET') {
      if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET || !env.SESSION_SECRET || env.SESSION_SECRET.length < 32) fail(503, '共享编辑服务尚未完成登录配置。');
    }
    if (url.pathname === '/auth/login' && request.method === 'GET') {
      const state = await seal({kind:'state', exp:now()+600000, nonce:url64(crypto.getRandomValues(new Uint8Array(24)))}, env);
      const authorize = new URL('https://github.com/login/oauth/authorize');
      authorize.searchParams.set('client_id', env.GITHUB_CLIENT_ID);
      authorize.searchParams.set('redirect_uri', `${url.origin}/auth/callback`);
      authorize.searchParams.set('state', state);
      return new Response(null, {status:302, headers:{Location:authorize.href,
        'Set-Cookie':`rsi_oauth_state=${state}; HttpOnly; Secure; SameSite=Lax; Path=/auth/; Max-Age=600`}});
    }
    if (url.pathname === '/auth/callback' && request.method === 'GET') {
      const state = url.searchParams.get('state');
      const cookie = /(?:^|;\s*)rsi_oauth_state=([^;]+)/.exec(request.headers.get('Cookie') || '')?.[1];
      if (!state || !cookie || state !== cookie) fail(403, '登录校验失败，请关闭窗口后重新登录。');
      await open(state, env, 'state');
      if (url.searchParams.has('error') || !url.searchParams.get('code')) fail(401, 'GitHub 授权未完成。');
      const exchanged = await requestFetch('https://github.com/login/oauth/access_token', {method:'POST', headers:{'Accept':'application/json','Content-Type':'application/json'}, body:JSON.stringify({client_id:env.GITHUB_CLIENT_ID, client_secret:env.GITHUB_CLIENT_SECRET, code:url.searchParams.get('code'), redirect_uri:`${url.origin}/auth/callback`})});
      const auth = await exchanged.json();
      if (!exchanged.ok || !auth.access_token) fail(401, 'GitHub 授权失败，请重新登录。');
      const who = await identity({access:auth.access_token}, env);
      if (!who.canEdit) fail(403, '此 GitHub 账户没有问答仓库的写入权限。');
      const token = await seal({kind:'session', access:auth.access_token, exp:now()+Math.min(3600,auth.expires_in || 3600)*1000}, env);
      const payload = JSON.stringify({type:'rsi-qa-auth', token}).replaceAll('<','\\u003c');
      return new Response(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>登录完成</title><p>登录完成，可以返回问答页面。</p><script>if(window.opener){window.opener.postMessage(${payload},${JSON.stringify(frontend.origin)});window.close();}</script></html>`, {headers:{'Content-Type':'text/html; charset=utf-8','Set-Cookie':'rsi_oauth_state=; HttpOnly; Secure; SameSite=Lax; Path=/auth/; Max-Age=0'}});
    }
    if (url.pathname === '/api/session' && request.method === 'GET') return json(await identity(await session(request,env),env));
    if (url.pathname === '/api/questions' && request.method === 'GET') {
      const s = request.headers.has('Authorization') ? await session(request,env) : null;
      return json({questions:await readQuestions(env,s?.access)});
    }
    const match = /^\/api\/questions(?:\/(QA-\d{3,}))?$/.exec(url.pathname);
    if (match && ['POST','PUT'].includes(request.method)) {
      if (origin !== frontend.origin) fail(403, '请从研究网站提交修改。');
      const s = await session(request,env);
      const who = await identity(s,env);
      if (!who.canEdit) fail(403, '你没有此仓库的编辑权限。');
      if ((request.method === 'POST' && match[1]) || (request.method === 'PUT' && !match[1])) fail(405, '请求方式不正确。');
      if (Number(request.headers.get('Content-Length') || 0) > 65000) fail(413, '提交内容过长。');
      const raw = await request.text();
      if (enc.encode(raw).length > 65000) fail(413, '提交内容过长。');
      let submitted; try { submitted=JSON.parse(raw); } catch { fail(400, '提交格式不正确。'); }
      const input = validateQuestion(submitted);
      let id=match[1], sha;
      if (request.method === 'POST') {
        const all = await readQuestions(env,s.access,true);
        id=`QA-${String(Math.max(0,...all.map(q=>Number(q.id.slice(3))))+1).padStart(3,'0')}`;
      } else {
        if (!/^[a-f0-9]{40}$/.test(submitted.sha || '')) fail(400, '缺少版本信息，请刷新问答后重试。');
        sha=submitted.sha;
      }
      const content = `---\nid: ${id}\ntitle: ${input.title}\nstatus: ${input.status}\nlevel: ${input.levels.join(',')}\ndate: ${new Date(now()).toISOString().slice(0,10)}\nsource: 网页编辑\ndiscussion:\n---\n\n### 当前回答\n\n${input.body}\n`;
      const result = await gh(env,`${repo(env)}/contents/${id}.md`,s.access,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({message:`${sha?'Update':'Add'} ${id} via Q&A editor`,content:b64(enc.encode(content)),branch:env.GITHUB_BRANCH || 'main',...(sha?{sha}:{})})});
      if ([409,422].includes(result.status)) { sharedCache=null; fail(409, '此问答已被其他人更新，或新问题编号发生冲突。你的草稿仍保留，请刷新共享内容后重新编辑。'); }
      if ([401,403,404].includes(result.status)) fail(403, '保存被 GitHub 拒绝，请检查 App 是否安装到此仓库，以及你的写入权限。');
      if (!result.ok) fail(502, 'GitHub 暂时无法保存，草稿仍保留，请稍后重试。');
      const saved = await result.json();
      const question={id,...input,sha:saved.content.sha};
      if (sharedCache?.repository === env.GITHUB_REPOSITORY) {
        sharedCache.questions=sharedCache.questions.filter(q=>q.id!==id).concat(question).sort((a,b)=>a.id.localeCompare(b.id,'en',{numeric:true}));
        sharedCache.exp=now()+90000;
      }
      return json({question,commit:saved.commit.sha,publishing:true},sha?200:201);
    }
    fail(404,'接口不存在。');
  }
  return {async fetch(request,env) {
    let response;
    try {response=await route(request,env);} catch(error) {response=json({error:error.status?error.message:'保存服务暂时不可用，请稍后重试。'},error.status || 500);}
    const headers = new Headers(response.headers);
    const allowed = new URL(env.FRONTEND_URL || 'https://shuping126.github.io/rethinking-rsi/qa.html').origin;
    if (request.headers.get('Origin') === allowed) headers.set('Access-Control-Allow-Origin',allowed);
    headers.set('Vary','Origin'); headers.set('Cache-Control','no-store');
    headers.set('Access-Control-Allow-Methods','GET, POST, PUT, OPTIONS');
    headers.set('Access-Control-Allow-Headers','Authorization, Content-Type');
    headers.set('X-Content-Type-Options','nosniff'); headers.set('Referrer-Policy','no-referrer');
    headers.set('X-Frame-Options','DENY');
    return new Response(response.body,{status:response.status,headers});
  }};
}
export default createWorker();
