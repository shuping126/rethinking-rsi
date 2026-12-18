(() => {
  const seed = document.querySelector('#qa-bootstrap');
  if (!seed) return;
  const config = JSON.parse(seed.textContent);
  const api = config.apiUrl?.replace(/\/$/,'') || '';
  const list = document.querySelector('#qa-list');
  const dialog = document.querySelector('#qa-editor');
  const form = document.querySelector('#qa-form');
  const banner = document.querySelector('#qa-service-status');
  const login = document.querySelector('#qa-login');
  const logout = document.querySelector('#qa-logout');
  const save = document.querySelector('#qa-save');
  const errorBox = document.querySelector('#qa-form-status');
  const sessionKey = 'rsi-qa-session:' + api;
  let token='';
  try { token=sessionStorage.getItem(sessionKey) || ''; } catch (_) {}
  let user=null, questions=config.questions, editing=null, busy=false, dirty=false, popup=null, nonce='', publicReady=false, loginReady=false;
  const escape = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const validLink = href => !href.startsWith('//') && (!/^[a-z][a-z0-9+.-]*:/i.test(href) || /^https?:/i.test(href));
  function inline(text) {
    return text.split(/(\*\*.+?\*\*|`[^`]+`|\[[^\]]+\]\([^\s)]+\))/g).map(piece => {
      if (piece.startsWith('**') && piece.endsWith('**')) return '<strong>'+inline(piece.slice(2,-2))+'</strong>';
      if (piece.startsWith('`') && piece.endsWith('`')) return '<code>'+escape(piece.slice(1,-1))+'</code>';
      const m=/^\[([^\]]+)\]\(([^\s)]+)\)$/.exec(piece);
      if (m && validLink(m[2])) return `<a href="${escape(m[2])}">${escape(m[1])}</a>`;
      return escape(piece);
    }).join('');
  }
  function markdown(text) {
    const out=[], paragraph=[];
    let inList=false;
    const flush=()=>{if(paragraph.length){out.push('<p>'+inline(paragraph.join(' '))+'</p>');paragraph.length=0;}};
    for (let line of (text+'\n').split(/\r?\n/)) {
      line=line.trim();
      if (!line) {flush();if(inList){out.push('</ul>');inList=false;}}
      else if (line.startsWith('- ')) {flush();if(!inList){out.push('<ul>');inList=true;}out.push('<li>'+inline(line.slice(2))+'</li>');}
      else if (/^#{2,4}\s/.test(line)) {flush();if(inList){out.push('</ul>');inList=false;}const m=/^(#{2,4})\s+(.+)$/.exec(line);out.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`);}
      else {if(inList){out.push('</ul>');inList=false;}paragraph.push(line);}
    }
    return out.join('');
  }
  function render() {
    const wasOpen=new Set([...list.querySelectorAll('details[open]')].map(x=>x.id));
    list.innerHTML=questions.map(q=>`<details class="qa" id="${escape(q.id)}" data-qa data-level="${escape(q.levels.join(','))}" data-status="${escape(q.status)}" ${wasOpen.size===0 || wasOpen.has(q.id)?'open':''}>
      <summary><div class="row"><div><div class="meta"><span>${escape(q.id)}</span><span class="pill ${['待讨论','待验证'].includes(q.status)?'pending':''}">${escape(q.status)}</span><span>${escape(q.levels.join(' / '))}</span></div><h2>${escape(q.title)}</h2></div><span class="toggle" aria-hidden="true">+</span></div></summary>
      <div class="answer">${q.details?'<div class="question-details"><strong>问题补充</strong>'+markdown(q.details)+'</div>':''}${q.body.trim()?markdown(q.body):'<p class="unanswered">等待维护者回答。</p>'}<div class="qa-footer"><button class="text-button" data-edit-qa="${escape(q.id)}" ${user?.canEdit?'':'hidden'}>${q.body.trim()?'编辑问题与答案':'填写回答'}</button><button class="text-button" data-copy="${escape(q.id)}">复制本条链接</button><span class="inline-status" role="status" aria-live="polite"></span></div></div></details>`).join('');
    document.dispatchEvent(new CustomEvent('rsi:qa-changed'));
  }
  async function request(path, options={}) {
    const response=await fetch(api+path,{...options,headers:{...(options.body?{'Content-Type':'application/json'}:{}),...(token?{Authorization:'Bearer '+token}:{}),...options.headers},cache:'no-store'});
    let data; try {data=await response.json();} catch {throw new Error('保存服务返回了无法识别的响应，请稍后重试。');}
    if (!response.ok) {
      const error=new Error(data.error || '请求失败，请稍后重试。');error.status=response.status;
      if(response.status===401){token='';user=null;try{sessionStorage.removeItem(sessionKey);}catch(_){}authUI();}
      throw error;
    }
    return data;
  }
  function authUI() {
    login.hidden=!!user; login.disabled=!api || !loginReady;
    login.textContent=loginReady?'维护者登录':'维护者登录（待配置）';
    logout.hidden=!user;
    document.querySelector('#qa-form-login').hidden=!editing || !!user;
    document.querySelector('#qa-form-login').disabled=!api || !loginReady;
    document.querySelector('#qa-account').textContent=user?`已登录 ${user.login}${user.canEdit?'':'（只读）'}`:'';
    save.disabled=busy || !api || (editing?!user?.canEdit:!publicReady);
    list.querySelectorAll('[data-edit-qa]').forEach(b=>{b.hidden=!user?.canEdit;});
    if(dialog.open) document.querySelector('#qa-form-auth').textContent=!editing?'无需登录，问题提交后对所有访客可见。':!user?'请维护者登录后修改，草稿会保留。':!user.canEdit?'当前账户没有维护权限。':'';
  }
  async function refresh() {
    if(!api) return;
    const data=await request('/api/questions');
    questions=data.questions;
    render();
    banner.textContent='共享问答已同步。';
  }
  function startLogin() {
    if(!api)return;
    popup=window.open(api+'/auth/login','rsi-qa-github-login','popup,width=600,height=720');
    if(!popup) banner.textContent='登录窗口被拦截，请允许此网站打开弹窗后重试。';
  }
  login.addEventListener('click',startLogin);
  document.querySelector('#qa-form-login').addEventListener('click',startLogin);
  addEventListener('message',async event=>{
    if(!api || event.origin!==new URL(api).origin || event.source!==popup || event.data?.type!=='rsi-qa-auth' || typeof event.data.token!=='string')return;
    token=event.data.token;
    try {
      user=await request('/api/session');
      try{sessionStorage.setItem(sessionKey,token);}catch(_){}
      authUI();
      await refresh();
    } catch(error){banner.textContent=error.message;}
  });
  logout.addEventListener('click',()=>{token='';user=null;try{sessionStorage.removeItem(sessionKey);}catch(_){}authUI();banner.textContent='已退出本浏览器的编辑登录。';});
  function openEditor(id=null) {
    editing=id?questions.find(x=>x.id===id):null;
    if(id&&!editing)return;
    form.reset();dirty=false;errorBox.textContent='';
    nonce=crypto.randomUUID();
    document.querySelector('#qa-editor-title').textContent=editing?'编辑问题与答案':'添加问题';
    form.elements.title.value=editing?.title || '';
    form.elements.body.value=editing?.body || '';
    form.elements.details.value=editing?.details || '';
    for(const id of ['qa-answer-field','qa-state-field','qa-show-preview'])document.getElementById(id).hidden=!editing;
    document.querySelector('#qa-preview').hidden=true;
    save.textContent=editing?'保存修改':'提交问题';
    form.elements.status.value=editing?.status || '待讨论';
    form.querySelectorAll('[name=level]').forEach(x=>{x.checked=(editing?.levels || ['L0']).includes(x.value);});
    document.querySelector('#qa-preview').innerHTML=markdown(form.elements.body.value);
    dialog.showModal();authUI();form.elements.title.focus();
  }
  document.querySelector('#qa-add').addEventListener('click',()=>openEditor());
  list.addEventListener('click',event=>{const b=event.target.closest('[data-edit-qa]');if(b)openEditor(b.dataset.editQa);});
  form.addEventListener('input',()=>{dirty=true;});
  function close() {if(busy)return;if(dirty&&!confirm('关闭编辑窗口会丢弃尚未保存的修改，是否关闭？'))return;dialog.close();}
  document.querySelector('#qa-cancel').addEventListener('click',close);
  dialog.addEventListener('cancel',event=>{event.preventDefault();close();});
  document.querySelector('#qa-show-preview').addEventListener('click',()=>{
    const preview=document.querySelector('#qa-preview');preview.innerHTML=markdown(form.elements.body.value)||'<p>暂未填写回答。</p>';preview.hidden=!preview.hidden;
  });
  document.querySelector('#qa-refresh').addEventListener('click',()=>refresh().catch(error=>{banner.textContent=error.message;}));
  form.addEventListener('submit',async event=>{
    event.preventDefault(); if(busy || !api || (editing?!user?.canEdit:!publicReady))return;
    const levels=[...form.querySelectorAll('[name=level]:checked')].map(x=>x.value);
    if(!levels.length){errorBox.textContent='请至少选择一个关联层级。';return;}
    if(!form.reportValidity())return;
    busy=true;authUI();save.textContent='正在保存…';errorBox.textContent='正在保存，请稍候。';
    const payload={title:form.elements.title.value,details:form.elements.details.value,levels,...(editing?{body:form.elements.body.value,status:form.elements.status.value,sha:editing.sha}:{nonce,website:form.elements.website.value})};
    try {
      const data=await request('/api/questions'+(editing?'/'+editing.id:''),{method:editing?'PUT':'POST',body:JSON.stringify(payload)});
      questions=questions.filter(x=>x.id!==data.question.id).concat(data.question).sort((a,b)=>a.id.localeCompare(b.id,'en',{numeric:true}));
      dirty=false;dialog.close();render();
      for(const id of ['qa-search','qa-level','qa-status'])document.getElementById(id).value='';
      document.dispatchEvent(new CustomEvent('rsi:qa-changed'));
      const saved=document.getElementById(data.question.id);saved.open=true;saved.scrollIntoView({block:'start'});
      banner.textContent=editing?'修改已保存，其他访客刷新后即可查看。':'问题已提交，无需登录。其他访客刷新后即可查看，等待维护者回答。';
    } catch(error) {
      errorBox.textContent=error.message;
      if(error.status===409)errorBox.textContent+=' 请先复制草稿，关闭窗口并刷新共享内容后重试。';
    } finally {busy=false;save.textContent=editing?'保存修改':'提交问题';authUI();}
  });
  authUI();
  if(!api){banner.textContent='共享编辑服务待连接。现有问答可正常阅读；连接服务并登录后即可保存修改。';return;}
  (async()=>{
    try{const health=await request('/health');publicReady=!!health.publicQuestions;loginReady=!!health.configured;authUI();}catch(error){banner.textContent=error.message;}
    if(token){try{user=await request('/api/session');}catch(error){banner.textContent=error.message;}authUI();}
    try{await refresh();}catch(error){banner.textContent='共享内容暂时无法同步，当前显示已发布版本。'+error.message;}
  })();
})();
