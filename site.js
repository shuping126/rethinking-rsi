(() => {
  let cards = [...document.querySelectorAll('[data-qa]')];
  const search = document.querySelector('#qa-search');
  const level = document.querySelector('#qa-level');
  const status = document.querySelector('#qa-status');
  const count = document.querySelector('#qa-count');
  const empty = document.querySelector('#qa-empty');
  function filter() {
    const query = (search?.value || '').trim().toLocaleLowerCase();
    let visible = 0;
    for (const card of cards) {
      const match = (!query || card.textContent.toLocaleLowerCase().includes(query)) &&
        (!level.value || card.dataset.level.split(',').includes(level.value)) &&
        (!status.value || card.dataset.status === status.value);
      card.hidden = !match;
      if (match) visible++;
    }
    if (count) count.textContent = `显示 ${visible} / ${cards.length} 条问答`;
    if (empty) empty.hidden = visible !== 0;
  }
  for (const control of [search, level, status]) control?.addEventListener('input', filter);
  if (cards.length) filter();
  function revealHash() {
    const id = decodeURIComponent(location.hash.slice(1));
    const card = document.getElementById(id);
    if (!card?.matches('[data-qa]')) return;
    if (search) search.value = '';
    if (level) level.value = '';
    if (status) status.value = '';
    filter();
    card.open = true;
    card.scrollIntoView({block:'start'});
  }
  addEventListener('hashchange', revealHash);
  if (location.hash) revealHash();
  document.addEventListener('click', async (event) => {
      const button = event.target.closest('[data-copy]');
      if (!button) return;
      const link = new URL(location.href);
      link.hash = button.dataset.copy;
      const feedback = button.parentElement.querySelector('[role=status]');
      try {
        await navigator.clipboard.writeText(link.href);
        feedback.textContent = '链接已复制';
      } catch (_) {
        location.hash = button.dataset.copy;
        feedback.textContent = '已定位到此问答，请复制地址栏链接';
      }
  });
  document.addEventListener('rsi:qa-changed', () => {
    cards = [...document.querySelectorAll('[data-qa]')];
    if (level) {
      const existing = new Set([...level.options].map(x => x.value));
      for (const key of new Set(cards.flatMap(x => x.dataset.level.split(',')))) {
        if (!existing.has(key)) { const option=document.createElement('option'); option.value=key; option.textContent=key; level.append(option); }
      }
    }
    filter();
    if (location.hash) revealHash();
  });
  document.querySelector('#expand-all')?.addEventListener('click', () => cards.forEach(x => {if (!x.hidden) x.open = true;}));
  document.querySelector('#collapse-all')?.addEventListener('click', () => cards.forEach(x => {if (!x.hidden) x.open = false;}));
  addEventListener('beforeprint', () => cards.forEach(x => {x.dataset.wasOpen = String(x.open); x.open = true;}));
  addEventListener('afterprint', () => cards.forEach(x => {x.open = x.dataset.wasOpen === 'true';}));
})();
