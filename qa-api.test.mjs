import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash, webcrypto} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createWorker, parseQuestion} from './qa-api.mjs';
if (!globalThis.crypto) globalThis.crypto=webcrypto;
const frontend='https://shuping126.github.io';
const env={GITHUB_REPOSITORY:'shuping126/rethinking-rsi',GITHUB_BRANCH:'main',FRONTEND_URL:frontend+'/rethinking-rsi/qa.html',GITHUB_CLIENT_ID:'test-client',GITHUB_CLIENT_SECRET:'test-secret',SESSION_SECRET:'only-a-test-secret-with-at-least-32-characters'};
const digest=text=>createHash('sha1').update(`blob ${Buffer.byteLength(text)}\0`).update(text).digest('hex');
const response=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});
function fixture(){
  const files=new Map(Array.from({length:8},(_,i)=>{const name=`QA-${String(i+1).padStart(3,'0')}.md`;const content=readFileSync(new URL(name,import.meta.url),'utf8');return [name,{content,sha:digest(content)}];}));
  let canEdit=true,writes=0,clock=Date.now(),publicLimited=false;
  const access='fake-github-user-access-token';
  async function mockFetch(input,options={}){
    const url=String(input);const method=options.method || 'GET';
    if(url===env.FRONTEND_URL.replace('qa.html','questions.json'))return response({questions:[...files.values()].map(f=>parseQuestion(f.content,f.sha))});
    if(publicLimited && url.includes('/contents/?ref=') && !options.headers?.Authorization)return response({message:'rate limited'},403);
    if(url==='https://github.com/login/oauth/access_token')return response({access_token:access,expires_in:3600});
    if(url==='https://api.github.com/user')return response({login:'shuping126',avatar_url:'https://avatars.githubusercontent.com/u/1'});
    if(url==='https://api.github.com/repos/shuping126/rethinking-rsi')return response({permissions:{push:canEdit}});
    if(url.includes('/contents/?ref='))return response([...files].map(([name,f])=>({type:'file',name,sha:f.sha,download_url:`https://raw.githubusercontent.com/shuping126/rethinking-rsi/main/${name}`})));
    if(url.startsWith('https://raw.githubusercontent.com/'))return new Response(files.get(url.split('/').pop()).content);
    if(method==='PUT' && url.includes('/contents/')){
      const name=url.split('/').pop();const data=JSON.parse(options.body);const current=files.get(name);
      if(current && data.sha!==current.sha)return response({message:'conflict'},409);
      if(!current && data.sha)return response({message:'missing'},404);
      const content=Buffer.from(data.content,'base64').toString('utf8'),sha=digest(content);
      files.set(name,{content,sha});writes++;
      return response({content:{sha},commit:{sha:'a'.repeat(40)}},current?200:201);
    }
    throw Error('Unexpected request: '+method+' '+url);
  }
  const worker=createWorker({fetch:mockFetch,now:()=>clock});
  const call=(path,options={},environment=env)=>worker.fetch(new Request('https://qa.example.test'+path,{...options,headers:{Origin:frontend,...options.headers}}),environment);
  async function login(){
    const start=await call('/auth/login');assert.equal(start.status,302);
    const state=new URL(start.headers.get('Location')).searchParams.get('state');
    const cookie=start.headers.get('Set-Cookie').split(';')[0];
    const done=await call('/auth/callback?code=fake-code&state='+encodeURIComponent(state),{headers:{Cookie:cookie}});
    assert.equal(done.status,200);const html=await done.text();
    assert(!html.includes(access));assert(!html.includes(env.GITHUB_CLIENT_SECRET));
    return JSON.parse(/postMessage\((\{.*?\}),/.exec(html)[1]).token;
  }
  return {call,login,files,get writes(){return writes;},set canEdit(v){canEdit=v;},set publicLimited(v){publicLimited=v;},advance(){clock+=7200000;}};
}

test('anonymous API quota exhaustion falls back to published questions while authenticated writes use GitHub',async()=>{
  const f=fixture();f.publicLimited=true;
  const r=await f.call('/api/questions');assert.equal(r.status,200);assert.equal((await r.json()).questions.length,8);
  const token=await f.login();
  const saved=await f.call('/api/questions',{method:'POST',headers:{Authorization:'Bearer '+token},body:JSON.stringify({title:'限流后仍可新增',body:'',status:'待讨论',levels:['L0']})});
  assert.equal(saved.status,201);assert.equal((await saved.json()).question.id,'QA-009');
});

test('anonymous reads eight real questions without date/source metadata',async()=>{
  const f=fixture(),r=await f.call('/api/questions');assert.equal(r.status,200);
  const {questions}=await r.json();assert.equal(questions.length,8);assert.equal(questions[0].id,'QA-001');
  assert(!('source' in questions[0]));assert(!('date' in questions[0]));assert(!questions[0].body.startsWith('### 当前回答'));
});
test('unauthenticated and unrelated origins cannot write',async()=>{
  const f=fixture();assert.equal((await f.call('/api/questions',{method:'POST',body:'{}'})).status,401);
  const r=await f.call('/api/questions',{method:'POST',headers:{Origin:'https://attacker.example'},body:'{}'});
  assert.equal(r.status,403);assert.equal(r.headers.get('Access-Control-Allow-Origin'),null);assert.equal(f.writes,0);
});
test('OAuth callback rejects missing or mismatched state',async()=>{
  const f=fixture();assert.equal((await f.call('/auth/callback?code=x&state=forged')).status,403);
  assert.equal((await f.call('/auth/callback?code=x&state=forged',{headers:{Cookie:'rsi_oauth_state=different'}})).status,403);
});
test('authenticated editor creates a question with an empty answer and shared reads return it',async()=>{
  const f=fixture(),token=await f.login();
  const r=await f.call('/api/questions',{method:'POST',headers:{Authorization:'Bearer '+token},body:JSON.stringify({title:'新问题',body:'',status:'待讨论',levels:['L0']})});
  assert.equal(r.status,201);const data=await r.json();assert.equal(data.question.id,'QA-009');assert.equal(data.question.body,'');
  assert.equal(parseQuestion(f.files.get('QA-009.md').content,'x').title,'新问题');
  assert.equal((await (await f.call('/api/questions')).json()).questions.length,9);
});
test('editing preserves Unicode and rejects stale revisions without overwriting',async()=>{
  const f=fixture(),token=await f.login();
  const sha=f.files.get('QA-001.md').sha;
  const body={title:'修改后的问题',body:'**回答**\n\n<script>alert(1)</script>\n\n- 新证据',status:'待验证',levels:['L0','L2'],sha};
  const put=()=>f.call('/api/questions/QA-001',{method:'PUT',headers:{Authorization:'Bearer '+token},body:JSON.stringify(body)});
  assert.equal((await put()).status,200);const saved=f.files.get('QA-001.md').content;assert(saved.includes('修改后的问题'));assert(saved.includes(body.body));
  assert.equal((await put()).status,409);assert.equal(f.files.get('QA-001.md').content,saved);assert.equal(f.writes,1);
});
test('GitHub permissions are checked again on every write',async()=>{
  const f=fixture(),token=await f.login();f.canEdit=false;
  assert.equal((await f.call('/api/questions',{method:'POST',headers:{Authorization:'Bearer '+token},body:'{}'})).status,403);assert.equal(f.writes,0);
});
test('invalid payloads and non-QA paths are refused',async()=>{
  const f=fixture(),token=await f.login(),headers={Authorization:'Bearer '+token};
  for(const data of [{title:'x\nid: README',body:'',status:'待讨论',levels:['L0']},{title:'x',body:'',status:'invalid',levels:['L0']},{title:'x',body:'',status:'待讨论',levels:[]}]){
    assert.equal((await f.call('/api/questions',{method:'POST',headers,body:JSON.stringify(data)})).status,400);
  }
  assert.equal((await f.call('/api/questions/README',{method:'PUT',headers,body:'{}'})).status,404);assert.equal(f.writes,0);
});
test('tampered and expired sessions fail; missing configuration is explicit',async()=>{
  const f=fixture(),token=await f.login();
  assert.equal((await f.call('/api/session',{headers:{Authorization:'Bearer x'+token}})).status,401);
  f.advance();assert.equal((await f.call('/api/session',{headers:{Authorization:'Bearer '+token}})).status,401);
  assert.equal((await f.call('/auth/login',{}, {...env,SESSION_SECRET:''})).status,503);
});
