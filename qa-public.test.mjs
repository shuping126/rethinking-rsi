import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdirSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseQuestion} from './qa-api.mjs';
const require=createRequire(import.meta.url);
const {Miniflare,convertV4MiniflareOptions}=require(process.env.RSI_MINIFLARE_PATH || 'miniflare');
const root=dirname(fileURLToPath(import.meta.url));
mkdirSync(join(root,'.qa-tests'),{recursive:true});
const folder=mkdtempSync(join(root,'.qa-tests','public-'));
const questions=Array.from({length:8},(_,i)=>parseQuestion(readFileSync(join(root,`QA-${String(i+1).padStart(3,'0')}.md`),'utf8'),'a'.repeat(40)));
writeFileSync(join(folder,'harness.mjs'),`
import {createWorker} from '../../qa-api.mjs';
export {QuestionStore} from '../../public-store.mjs';
const questions=${JSON.stringify(questions)};
const json=x=>new Response(JSON.stringify(x),{headers:{'Content-Type':'application/json'}});
const mockFetch=async input=>{
 const url=String(input);
 if(url.includes('/contents/?ref='))return new Response('rate limited',{status:403});
 if(url.endsWith('/questions.json'))return json({questions});
 if(url==='https://github.com/login/oauth/access_token')return json({access_token:'test-access'});
 if(url==='https://api.github.com/user')return json({login:'maintainer'});
 if(url==='https://api.github.com/repos/shuping126/rethinking-rsi')return json({permissions:{push:true}});
 throw Error('Unexpected fetch '+url);
};
export default createWorker({fetch:mockFetch});
`);
const origin='https://shuping126.github.io';
const mfOptions={modules:true,scriptPath:join(folder,'harness.mjs'),compatibilityDate:'2026-12-18',durableObjects:{QA_STORE:{className:'QuestionStore',useSQLite:true}},durableObjectsPersist:join(folder,'storage'),bindings:{GITHUB_REPOSITORY:'shuping126/rethinking-rsi',FRONTEND_URL:origin+'/rethinking-rsi/qa.html',SESSION_SECRET:'test-only-secret-with-at-least-32-characters',GITHUB_CLIENT_ID:'fake-client',GITHUB_CLIENT_SECRET:'fake-secret'}};

test('real SQLite Durable Object: anonymous questions, permissions, revisions, persistence and submission limits',async()=>{
 const options=convertV4MiniflareOptions({...mfOptions,modules:[{type:'ESModule',path:join(folder,'harness.mjs')},{type:'ESModule',path:join(root,'qa-api.mjs')},{type:'ESModule',path:join(root,'public-store.mjs')}],modulesRoot:root,resourcePersistencePath:join(folder,'storage')});
 let mf=new Miniflare(options);
 const call=(path,options={})=>mf.dispatchFetch('https://api.example.test'+path,{redirect:'manual',...options,headers:{Origin:origin,'CF-Connecting-IP':'192.0.2.1',...options.headers}});
 const add=(title,extra={})=>call('/api/questions',{method:'POST',body:JSON.stringify({title,levels:['L0'],...extra})});
 try {
  assert.equal((await (await call('/api/questions')).json()).questions.length,8);
  assert.equal((await add('伪造正式答案',{body:'不可写入'})).status,403);
  assert.equal((await call('/api/questions',{method:'POST',headers:{Origin:'https://other.example'},body:'{}'})).status,403);
  assert.equal((await call('/api/questions/QA-001',{method:'PUT',body:'{}'})).status,401);
  const created=await add('公开提问：速度和加速度如何估计？',{details:'这里是问题背景。',nonce:'public-request-0001'});
  assert.equal(created.status,201);const {question}=await created.json();assert.equal(question.id,'QA-009');assert.equal(question.body,'');
  assert.equal((await add(question.title,{nonce:'public-request-0001'})).status,200);
  assert.equal((await (await call('/api/questions')).json()).questions.length,9);
  const start=await call('/auth/login');const state=new URL(start.headers.get('Location')).searchParams.get('state');
  const done=await call('/auth/callback?code=test&state='+encodeURIComponent(state),{headers:{Cookie:start.headers.get('Set-Cookie').split(';')[0]}});
  const token=JSON.parse(/postMessage\((\{.*?\}),/.exec(await done.text())[1]).token;
  const update={title:question.title,body:'维护者填写的正式回答',details:question.details,status:'方案说明',levels:['L0'],sha:question.sha};
  const edit=()=>call('/api/questions/'+question.id,{method:'PUT',headers:{Authorization:'Bearer '+token},body:JSON.stringify(update)});
  assert.equal((await edit()).status,200);assert.equal((await edit()).status,409);
  await mf.dispose();mf=new Miniflare(options);
  const afterRestart=(await (await call('/api/questions')).json()).questions;
  assert.equal(afterRestart.length,9);assert.equal(afterRestart.find(q=>q.id===question.id).body,update.body);
  for(let i=0;i<9;i++)assert.equal((await add('更多提问 '+i)).status,201);
  assert.equal((await add('超过频率限制')).status,429);
  assert.equal((await (await call('/api/questions')).json()).questions.length,18);
 } finally {await mf.dispose();}
});
