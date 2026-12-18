const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json; charset=utf-8'}});
const levels=['L0','L1','L2','L3','L3-A','L3-B','Pilot','写作'];
export class QuestionStore {
  constructor(ctx){this.storage=ctx.storage;}
  async fetch(request){
    const action=new URL(request.url).pathname;
    const data=request.method==='POST'?await request.json():{};
    if(action==='/list'){
      const records=await this.storage.list({prefix:'q:'});
      if(!records.size)return json({needsSeed:true});
      return json({questions:[...records.values()].sort((a,b)=>a.id.localeCompare(b.id,'en',{numeric:true}))});
    }
    if(action==='/seed'){
      await this.storage.transaction(async tx=>{
        if(await tx.get('seeded'))return;
        for(const q of data.questions){if(!await tx.get('q:'+q.id))await tx.put('q:'+q.id,q);}
        await tx.put('nextId',Math.max(0,...data.questions.map(q=>Number(q.id.slice(3))))+1);
        await tx.put('seeded',true);
      });
      return json({ok:true});
    }
    if(action==='/add'){
      return this.storage.transaction(async tx=>{
        const hour=Math.floor(Date.now()/3600000),day=Math.floor(hour/24);
        const rate=await tx.get('rate:'+data.network) || {};
        const total=await tx.get('daily') || {};
        if(rate.hour===hour && rate.count>=10 || total.day===day && total.count>=300)return json({error:'提交较频繁，请稍后再试。'},429);
        if(data.nonce){const previous=await tx.get('submission:'+data.network+':'+data.nonce);if(previous)return json({question:await tx.get('q:'+previous)},200);}
        const next=await tx.get('nextId');
        const id='QA-'+String(next).padStart(3,'0');
        const question={id,title:data.title,details:data.details,body:'',status:'待讨论',levels:data.levels,sha:crypto.randomUUID()};
        await tx.put('q:'+id,question);await tx.put('nextId',next+1);
        await tx.put('rate:'+data.network,{hour,count:rate.hour===hour?rate.count+1:1});
        await tx.put('daily',{day,count:total.day===day?total.count+1:1});
        if(data.nonce)await tx.put('submission:'+data.network+':'+data.nonce,id);
        return json({question},201);
      });
    }
    if(action==='/edit'){
      return this.storage.transaction(async tx=>{
        const current=await tx.get('q:'+data.id);
        if(!current)return json({error:'问题不存在，请刷新。'},404);
        if(current.sha!==data.sha)return json({error:'此问答已被更新。草稿仍保留，请刷新后合并修改。'},409);
        const question={...current,...data.question,sha:crypto.randomUUID()};
        await tx.put('q:'+data.id,question);return json({question});
      });
    }
    return json({error:'接口不存在。'},404);
  }
}

export async function publicQuestions(request,env,{authorize,seed,validate}){
  const url=new URL(request.url),match=/^\/api\/questions(?:\/(QA-\d{3,}))?$/.exec(url.pathname);
  if(!match)return null;
  if(!['GET','POST','PUT'].includes(request.method))return json({error:'请求方式不正确。'},405);
  if(request.method==='GET' && match[1])return json({error:'接口不存在。'},404);
  if(request.method!=='GET' && request.headers.get('Origin')!==new URL(env.FRONTEND_URL).origin)return json({error:'请从研究网站提交。'},403);
  let submitted,editor;
  if(request.method!=='GET'){
    if(request.method==='PUT')editor=await authorize();
    if(editor && !editor.canEdit)return json({error:'当前账户没有维护权限。'},403);
    if(Number(request.headers.get('Content-Length')||0)>65000)return json({error:'内容过长。'},413);
    const reader=request.body?.getReader();let size=0,chunks=[];
    if(reader)while(true){const chunk=await reader.read();if(chunk.done)break;size+=chunk.value.length;if(size>65000){await reader.cancel();return json({error:'内容过长。'},413);}chunks.push(chunk.value);}
    const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
    try{submitted=JSON.parse(new TextDecoder().decode(bytes));}catch{return json({error:'提交格式不正确。'},400);}
    if(!submitted || typeof submitted!=='object')return json({error:'提交格式不正确。'},400);
    if(request.method==='POST'){
      if(match[1])return json({error:'请求方式不正确。'},405);
      if(submitted.website)return json({error:'提交未通过校验。'},400);
      if(typeof submitted.title!=='string' || !submitted.title.trim() || submitted.title.length>240 || /[\r\n]/.test(submitted.title))return json({error:'请填写不超过240字的单行问题。'},400);
      if(submitted.body || submitted.status && submitted.status!=='待讨论')return json({error:'公开提交仅用于提出问题，正式回答由维护者填写。'},403);
      if(submitted.details!=null && (typeof submitted.details!=='string' || submitted.details.length>5000))return json({error:'问题补充请控制在5000字以内。'},400);
      if(submitted.levels && (!Array.isArray(submitted.levels)||!submitted.levels.length||submitted.levels.some(l=>!levels.includes(l))))return json({error:'请选择有效的关联层级。'},400);
      if(submitted.nonce!=null && !/^[\w-]{16,64}$/.test(submitted.nonce))return json({error:'提交标识无效，请重新打开提问框。'},400);
    }else{
      if(!match[1])return json({error:'请求方式不正确。'},405);
      validate(submitted);
      if(typeof submitted.sha!=='string'||submitted.sha.length>64)return json({error:'请刷新后重试。'},400);
      if(submitted.details!=null && (typeof submitted.details!=='string'||submitted.details.length>5000))return json({error:'问题补充过长。'},400);
    }
  }
  const stub=env.QA_STORE.get(env.QA_STORE.idFromName('shared-questions'));
  const call=(path,data)=>stub.fetch(new Request('https://store'+path,data?{method:'POST',body:JSON.stringify(data)}:{}));
  let listing=await call('/list');
  if((await listing.clone().json()).needsSeed){await call('/seed',{questions:await seed()});listing=await call('/list');}
  if(request.method==='GET')return listing;
  if(request.method==='POST'){
    // Cloudflare supplies this header. Only the digest is retained for submission limits.
    const network=[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(request.headers.get('CF-Connecting-IP')||'unknown')))].map(x=>x.toString(16).padStart(2,'0')).join('');
    return call('/add',{title:submitted.title.trim(),details:submitted.details?.trim()||'',levels:[...new Set(submitted.levels||['L0'])],network,nonce:submitted.nonce});
  }
  return call('/edit',{id:match[1],sha:submitted.sha,question:{...validate(submitted),details:submitted.details?.trim()||''}});
}
