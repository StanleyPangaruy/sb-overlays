(() => {
  const $ = (id) => document.getElementById(id);
  const fields = [...document.querySelectorAll('[data-k]')];
  let live = null;     // state currently on air (from server)
  let dirty = false;
  let ws = null;

  // ---------- Login (when the server has a password set) ----------
  const toLogin = () => { location.href = '/login?next=' + encodeURIComponent(location.pathname + location.search); };
  async function api(url, opts) {
    const res = await fetch(url, opts);
    if (res.status === 401) { toLogin(); throw new Error('Log in first.'); }
    return res;
  }
  api('/api/session').then((r) => r.json()).then(({ passwordOn }) => { $('logout').hidden = !passwordOn; }).catch(() => {});

  // ---------- Style being edited: usual or sb (each has its own settings) ----------
  const STYLES = { usual: 'Usual', sb: 'SB session' };
  const STYLE_KEY = 'sbo-style';
  const states = {};   // latest settings per style, from the server
  let style = new URLSearchParams(location.search).get('style');
  if (!(style in STYLES)) { try { style = localStorage.getItem(STYLE_KEY); } catch { style = null; } }
  if (!(style in STYLES)) style = 'usual';
  const overlayPath = (st) => (st === 'sb' ? '/overlay?theme=sb' : '/overlay');

  function showStyle() {
    document.body.dataset.style = style;
    for (const b of document.querySelectorAll('[data-style-btn]')) {
      b.classList.toggle('active', b.dataset.styleBtn === style);
      b.setAttribute('aria-pressed', String(b.dataset.styleBtn === style));
    }
    renderLinks();
  }

  // ---------- Links to paste into OBS (follow the Usual / SB switch) ----------
  function overlayLinks() {
    const o = location.origin;
    const sb = style === 'sb' ? '&theme=sb' : '';
    return [
      { name: 'Lower third', what: 'Title bar, ticker, clock, social links and seal', url: `${o}/overlay?only=lowerthird${sb}` },
      { name: 'Corner badge', what: 'The spinning logo, top right', url: `${o}/overlay?only=corner` },
      { name: 'Both together', what: 'Lower third and corner badge in one source', url: `${o}${overlayPath(style)}` },
    ];
  }

  async function copyText(text, btn, field) {
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch {
      // Plain http on the LAN has no clipboard API: fall back to a hidden field.
      const t = document.createElement('textarea');
      t.value = text;
      t.setAttribute('readonly', '');
      t.style.position = 'fixed'; t.style.opacity = '0';
      document.body.append(t);
      t.select();
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      t.remove();
    }
    // If the browser blocks copying, leave the link selected so Ctrl+C works.
    if (!ok && field) { field.focus(); field.select(); }
    btn.textContent = ok ? 'Copied' : 'Press Ctrl+C';
    btn.classList.toggle('done', ok);
    clearTimeout(btn._t);
    btn._t = setTimeout(() => { btn.textContent = 'Copy'; btn.classList.remove('done'); }, 1800);
  }

  function linkRow({ name, what, url }) {
    const li = document.createElement('li');
    li.className = 'link-row';
    const head = document.createElement('div');
    head.className = 'link-head';
    const b = document.createElement('b');
    b.textContent = name;
    head.append(b);
    if (what) { const s = document.createElement('span'); s.className = 'muted small'; s.textContent = what; head.append(s); }
    const field = document.createElement('input');
    field.readOnly = true;
    field.value = url;
    field.setAttribute('aria-label', `${name} link`);
    field.onfocus = () => field.select();
    const btn = document.createElement('button');
    btn.className = 'btn copy';
    btn.textContent = 'Copy';
    btn.onclick = () => copyText(url, btn, field);
    const line = document.createElement('div');
    line.className = 'link-line';
    line.append(field, btn);
    li.append(head, line);
    return li;
  }

  function renderLinks() {
    $('links-style').textContent = STYLES[style];
    $('link-list').replaceChildren(...overlayLinks().map(linkRow));
    $('dock-link').replaceChildren(linkRow({ name: 'Control panel', url: `${location.origin}/control${style === 'sb' ? '?style=sb' : ''}` }));
  }

  function switchStyle(next) {
    if (next === style || !(next in STYLES)) return;
    if (dirty && !confirm(`You have changes that aren't on air yet. Discard them and switch to ${STYLES[next]}?`)) return;
    style = next;
    try { localStorage.setItem(STYLE_KEY, style); } catch { /* storage unavailable */ }
    setDirty(false);
    showStyle();
    if (frame.getAttribute('src')) { frame.removeAttribute('src'); syncPreview(); }
    if (states[style]) onState(states[style]);
  }
  for (const b of document.querySelectorAll('[data-style-btn]')) b.onclick = () => switchStyle(b.dataset.styleBtn);

  // ---------- Collapsible sections (remembered per browser / OBS dock) ----------
  const OPEN_KEY = 'sbo-open-sections';
  const DEFAULT_OPEN = ['preview'];
  let openSet;
  try { openSet = new Set(JSON.parse(localStorage.getItem(OPEN_KEY)) || DEFAULT_OPEN); } catch { openSet = new Set(DEFAULT_OPEN); }
  for (const d of document.querySelectorAll('details[data-key]')) {
    d.open = openSet.has(d.dataset.key);
    d.addEventListener('toggle', () => {
      if (d.open) openSet.add(d.dataset.key); else openSet.delete(d.dataset.key);
      try { localStorage.setItem(OPEN_KEY, JSON.stringify([...openSet])); } catch { /* storage unavailable */ }
      if (d.dataset.key === 'preview') syncPreview();
    });
  }

  // ---------- Preview (only loaded while its section is open, to save CPU in OBS) ----------
  const frame = $('preview-frame');
  const previewBox = document.querySelector('details[data-key="preview"]');
  const fit = () => { frame.style.transform = `scale(${$('preview').clientWidth / 1920})`; };
  new ResizeObserver(fit).observe($('preview'));
  function syncPreview() {
    if (previewBox.open && !frame.getAttribute('src')) frame.src = `${overlayPath(style)}${style === 'sb' ? '&' : '?'}preview=1`;
    if (!previewBox.open && frame.getAttribute('src')) frame.removeAttribute('src');
  }
  showStyle();
  syncPreview();

  // ---------- Path helpers ----------
  const get = (obj, p) => p.split('.').reduce((o, k) => (o == null ? o : o[k]), obj);
  function set(obj, p, v) {
    const ks = p.split('.');
    let o = obj;
    for (const k of ks.slice(0, -1)) o = o[k] ??= {};
    o[ks.at(-1)] = v;
  }

  function readField(el) {
    const k = el.dataset.k;
    if (el.type === 'checkbox') return el.checked;
    if (el.type === 'range' || el.type === 'number') return Number(el.value);
    if (k === 'tickerItems') return el.value.split('\n').map((s) => s.trim()).filter(Boolean);
    return el.value;
  }

  function writeField(el, v) {
    const k = el.dataset.k;
    if (el.type === 'checkbox') el.checked = Boolean(v);
    else if (k === 'tickerItems') el.value = (v || []).join('\n');
    else el.value = v ?? '';
  }

  // The label box in the drawn title bar is as wide as its text in capitals.
  const labelInput = document.querySelector('.lt-live input');
  const measure = document.createElement('canvas').getContext('2d');
  function fitLabel() {
    const cs = getComputedStyle(labelInput);
    measure.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const text = (labelInput.value || labelInput.placeholder).toUpperCase();
    const pad = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
    const spacing = (parseFloat(cs.letterSpacing) || 0) * text.length;
    labelInput.style.width = Math.ceil(measure.measureText(text).width + spacing + pad + 4) + 'px';
  }
  labelInput.addEventListener('input', fitLabel);
  addEventListener('resize', fitLabel);

  function fillForm(s) {
    for (const el of fields) writeField(el, get(s, el.dataset.k));
    fitLabel();
    $('speed-val').textContent = s.tickerSpeed;
    renderTicker();
  }

  // ---------- Ticker: one row per line (the hidden textarea holds the real value) ----------
  const tickerText = $('ticker-text');
  const tickerList = $('ticker-list');
  let textMode = false;

  const tickerLines = () => tickerText.value.split('\n').map((s) => s.trim()).filter(Boolean);
  function setTickerLines(lines, focusIndex) {
    tickerText.value = lines.join('\n');
    tickerText.dispatchEvent(new Event('input')); // marks the panel as having unapplied changes
    renderTicker(focusIndex);
  }

  function growToFit(ta) {
    ta.style.height = 'auto';
    ta.style.height = ta.scrollHeight + 'px';
  }

  // Re-fit every line box when the panel changes width (window resize, OBS dock).
  let lastWidth = 0;
  new ResizeObserver(() => {
    if (tickerList.clientWidth === lastWidth) return;
    lastWidth = tickerList.clientWidth;
    for (const ta of tickerList.querySelectorAll('textarea')) growToFit(ta);
  }).observe(tickerList);

  function renderTicker(focusIndex) {
    const lines = tickerText.value.split('\n').map((s) => s.trim());
    const kept = lines.filter(Boolean);
    $('ticker-count').textContent = kept.length ? `${kept.length} line${kept.length > 1 ? 's' : ''}` : '';
    if (textMode) return;
    tickerList.replaceChildren();
    if (!kept.length) {
      const li = document.createElement('li');
      li.className = 'ticker-empty';
      li.textContent = 'No ticker lines yet. Add a line, or add news from Facebook below.';
      tickerList.append(li);
      return;
    }
    kept.forEach((text, i) => {
      const li = document.createElement('li');
      li.className = 'ticker-row';
      const ta = document.createElement('textarea');
      ta.rows = 1;
      ta.value = text;
      ta.setAttribute('aria-label', `Ticker line ${i + 1}`);
      ta.oninput = () => {
        const cur = tickerLines();
        cur[i] = ta.value.replace(/\n/g, ' ');
        tickerText.value = cur.join('\n');
        tickerText.dispatchEvent(new Event('input'));
        growToFit(ta);
      };
      // Enter adds a new line below; it never puts a line break inside a ticker line.
      ta.onkeydown = (e) => {
        if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
          e.preventDefault();
          insertBlank(i + 1);
        }
      };
      const acts = document.createElement('div');
      acts.className = 'row-acts';
      const btn = (label, title, fn, disabled) => {
        const b = document.createElement('button');
        b.className = 'btn icon';
        b.textContent = label;
        b.title = title;
        b.setAttribute('aria-label', `${title} (line ${i + 1})`);
        b.disabled = Boolean(disabled);
        b.onclick = fn;
        acts.append(b);
      };
      btn('↑', 'Move up', () => { const c = tickerLines(); [c[i - 1], c[i]] = [c[i], c[i - 1]]; setTickerLines(c); }, i === 0);
      btn('↓', 'Move down', () => { const c = tickerLines(); [c[i + 1], c[i]] = [c[i], c[i + 1]]; setTickerLines(c); }, i === kept.length - 1);
      btn('✕', 'Remove', () => { const c = tickerLines(); c.splice(i, 1); setTickerLines(c); });
      li.append(ta, acts);
      tickerList.append(li);
      requestAnimationFrame(() => growToFit(ta));
      if (i === focusIndex) requestAnimationFrame(() => ta.focus());
    });
  }

  // A new, still-empty row: it only becomes a ticker line once something is typed in it.
  function insertBlank(index) {
    const li = document.createElement('li');
    li.className = 'ticker-row';
    const ta = document.createElement('textarea');
    ta.rows = 1;
    ta.placeholder = 'HEADLINE: one sentence about it.';
    ta.setAttribute('aria-label', 'New ticker line');
    ta.oninput = () => {
      const cur = tickerLines();
      cur.splice(Math.min(index, cur.length), 0, ta.value.replace(/\n/g, ' '));
      tickerText.value = cur.join('\n');
      tickerText.dispatchEvent(new Event('input'));
      renderTicker(index);
      const again = tickerList.children[index]?.querySelector('textarea');
      if (again) { again.focus(); again.setSelectionRange(again.value.length, again.value.length); }
    };
    ta.onblur = () => { if (!ta.value.trim()) li.remove(); };
    li.append(ta);
    tickerList.querySelector('.ticker-empty')?.remove();
    tickerList.insertBefore(li, tickerList.children[index] || null);
    ta.focus();
  }

  $('ticker-add').onclick = () => {
    if (textMode) { tickerText.focus(); return; }
    // New lines go before a closing hashtag line, so the hashtags stay last.
    const cur = tickerLines();
    const at = cur.length && /^(#\S+\s*)+$/.test(cur.at(-1)) ? cur.length - 1 : cur.length;
    insertBlank(at);
  };

  $('ticker-mode').onclick = () => {
    textMode = !textMode;
    tickerText.hidden = !textMode;
    tickerList.hidden = textMode;
    $('ticker-mode').textContent = textMode ? 'Edit line by line' : 'Edit all as text';
    $('ticker-mode').setAttribute('aria-pressed', String(textMode));
    if (textMode) tickerText.focus(); else renderTicker();
  };
  tickerText.addEventListener('input', () => { if (textMode) renderTicker(); });

  function collectPatch() {
    const patch = {};
    for (const el of fields) set(patch, el.dataset.k, readField(el));
    return patch;
  }

  // ---------- Dirty tracking ----------
  function setDirty(v) {
    dirty = v;
    $('applybar').hidden = !v;
  }

  // Checkboxes and colors go on air immediately; text waits for Apply.
  const INSTANT = (el) => el.type === 'checkbox' || el.type === 'color' || el.type === 'range';

  for (const el of fields) {
    el.addEventListener('input', () => {
      if (el.type === 'range') $('speed-val').textContent = el.value;
      if (INSTANT(el)) {
        const patch = {};
        set(patch, el.dataset.k, readField(el));
        send(patch);
      } else {
        setDirty(true);
      }
    });
  }

  function apply() {
    if (!dirty) return;
    send(collectPatch());
    setDirty(false);
  }

  $('btn-apply').onclick = apply;
  $('btn-revert').onclick = () => { if (live) fillForm(live); setDirty(false); };
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); apply(); }
  });


  $('btn-reset').onclick = async () => {
    if (!confirm(`Reset the ${STYLES[style]} settings to the defaults? The logo and corner badge are kept.`)) return;
    await api(`/api/reset?style=${style}`, { method: 'POST' });
    setDirty(false);
  };

  // ---------- Logo ----------
  $('logo-file').onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const res = await api('/api/logo', { method: 'POST', headers: { 'content-type': f.type }, body: f });
    if (!res.ok) alert((await res.json()).error || 'Upload failed');
    e.target.value = '';
  };

  // ---------- Live connection ----------
  function send(patch) {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: 'patch', style, patch }));
    else api(`/api/state?style=${style}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) });
  }

  function onState(s) {
    live = s;
    // The editor's title bar and ticker use the overlay's real colours.
    document.body.style.setProperty('--lt-bar', s.colors?.bar || '#d7141a');
    document.body.style.setProperty('--lt-ticker', s.colors?.ticker || '#0c2d6b');
    document.body.classList.toggle('ticker-on', Boolean(s.tickerVisible));
    if (!dirty) {
      fillForm(s);
    } else {
      // Keep the operator's unsaved text but sync instant controls.
      for (const el of fields) if (INSTANT(el)) writeField(el, get(s, el.dataset.k));
    }
  }

  function connect() {
    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    ws.onopen = () => { $('conn').textContent = 'connected'; $('conn').className = 'conn ok'; };
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.type === 'error' && m.login) return toLogin();
      if (m.type !== 'state') return;
      const st = m.style || 'usual';
      states[st] = m.state;
      if (st === style) onState(m.state);
    };
    ws.onclose = () => {
      $('conn').textContent = 'disconnected — retrying';
      $('conn').className = 'conn bad';
      setTimeout(connect, 1500);
    };
  }
  connect();

  // ---------- Facebook ----------
  let fbPosts = [];

  api('/api/facebook/status').then((r) => r.json()).then(({ configured }) => {
    $('fb-status').textContent = configured
      ? 'Facebook Page connected. Fetch posts, tick the ones you want, then add them to the ticker.'
      : 'Facebook is not set up yet. Add FB_PAGE_ID and FB_PAGE_TOKEN to the server settings (.env locally, cPanel on the VPS) and restart (see README).';
    $('fb-fetch').disabled = !configured;
  });

  // Words that end in a period but don't end a sentence (Hon., Brgy., a.m., single initials…).
  const ABBR = /^(hon|brgy|bgy|sto|sta|mr|mrs|ms|dr|engr|atty|gov|sen|rep|kgd|kgg|gng|bb|kap|konsi|sgt|capt|col|gen|prof|pres|no|nos|st|jr|sr|inc|corp|vs|etc|[a-z])$/i;
  const DOTTED = /^([a-z]\.)+[a-z]$/i; // a.m, p.m, e.g

  function splitSentences(t) {
    const out = [];
    const re = /[.!?]+["')\]]*(?=\s|$)/g;
    let start = 0;
    let m;
    while ((m = re.exec(t))) {
      const end = m.index + m[0].length;
      if (m[0][0] === '.') {
        const word = t.slice(start, m.index).split(/\s+/).pop().replace(/^[^A-Za-z]+/, '');
        if (ABBR.test(word) || DOTTED.test(word) || /\d$/.test(word)) continue;
      }
      if (/^\s*[a-z]/.test(t.slice(end))) continue; // next word lowercase → not a sentence break
      out.push(t.slice(start, end).trim());
      start = end;
    }
    const rest = t.slice(start).trim();
    if (rest) out.push(rest);
    return out;
  }

  // Always ends on a whole sentence — never cut mid-sentence or add "…".
  function summarize(msg) {
    let t = msg;
    if ($('fb-firstpara').checked) t = t.split(/\n\s*\n/)[0];
    t = t.replace(/\s+/g, ' ').trim();
    const max = Number($('fb-max').value) || 200;

    let out = '';
    for (const s of splitSentences(t)) {
      const next = out ? `${out} ${s}` : s;
      if (out && next.length > max) break;
      out = next;
      if (out.length >= max) break;
    }

    // Headlines often have no punctuation: add a period (before any trailing emoji).
    const [, body, tail] = out.match(/^(.*?)([\s\p{Extended_Pictographic}️‍]*)$/su);
    if (body && !/[.!?]["')\]]*$/.test(body)) out = body.replace(/[\s,;:|–—-]+$/, '') + '.' + tail;
    return out;
  }

  function renderFb() {
    const list = $('fb-list');
    list.innerHTML = '';
    for (const p of fbPosts) {
      const li = document.createElement('li');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.dataset.id = p.id;
      const body = document.createElement('div');
      const meta = document.createElement('div');
      meta.className = 'meta';
      meta.textContent = new Date(p.created).toLocaleString() + ' · ';
      const a = document.createElement('a');
      a.href = p.url; a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'open post';
      meta.append(a);
      const msg = document.createElement('div');
      msg.className = 'msg';
      msg.textContent = summarize(p.message);
      body.append(meta, msg);
      li.append(cb, body);
      li.onclick = (e) => { if (e.target.tagName !== 'INPUT' && e.target.tagName !== 'A') cb.checked = !cb.checked; };
      list.append(li);
    }
    $('fb-actions').hidden = fbPosts.length === 0;
  }

  $('fb-max').oninput = renderFb;
  $('fb-firstpara').onchange = renderFb;

  $('fb-fetch').onclick = async () => {
    $('fb-fetch').disabled = true;
    $('fb-fetch').textContent = 'Fetching…';
    try {
      const res = await api('/api/facebook/posts?limit=15');
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      fbPosts = body.posts;
      if (!fbPosts.length) $('fb-status').textContent = 'No text posts found on the Page.';
      renderFb();
    } catch (err) {
      $('fb-status').textContent = 'Facebook error: ' + err.message;
    } finally {
      $('fb-fetch').disabled = false;
      $('fb-fetch').textContent = 'Fetch latest posts';
    }
  };

  function selectedTexts() {
    const ids = [...document.querySelectorAll('#fb-list input:checked')].map((c) => c.dataset.id);
    return fbPosts.filter((p) => ids.includes(p.id)).map((p) => summarize(p.message));
  }

  function putInTicker(replace) {
    const texts = selectedTexts();
    if (!texts.length) return alert('Tick at least one post first.');
    setTickerLines([...(replace ? [] : tickerLines()), ...texts]);
    $('ticker-list').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  $('fb-add').onclick = () => putInTicker(false);
  $('fb-replace').onclick = () => putInTicker(true);

  // ---------- AI rewrite (Claude Haiku) ----------
  let aiItems = [];    // { text, origin, note, use }
  let aiDropped = [];  // { text, reason, keep }

  api('/api/ai/status').then((r) => r.json()).then(({ configured }) => {
    $('ai-box').hidden = !configured;
    $('ai-off').hidden = configured;
  }).catch(() => {});

  // Posts pasted from Facebook: one per line, unless the paste uses blank lines between posts.
  function pastedPosts() {
    const t = $('ai-paste').value.replace(/\r/g, '').trim();
    if (!t) return [];
    const parts = /\n\s*\n/.test(t) ? t.split(/\n\s*\n/) : t.split('\n');
    return parts.map((s) => s.trim()).filter(Boolean).map((text) => ({ text }));
  }

  function tickedPosts() {
    const ids = [...document.querySelectorAll('#fb-list input:checked')].map((c) => c.dataset.id);
    return fbPosts.filter((p) => ids.includes(p.id)).map((p) => ({ text: p.message, created: p.created }));
  }

  const currentTicker = () => tickerLines();

  $('ai-run').onclick = async () => {
    const posts = [...tickedPosts(), ...pastedPosts()];
    if (!posts.length) { $('ai-status').textContent = 'Tick a Facebook post above or paste some posts first.'; return; }
    $('ai-run').disabled = true;
    $('ai-status').textContent = `Rewriting ${posts.length} post${posts.length > 1 ? 's' : ''}…`;
    try {
      const res = await api(`/api/ai/ticker?style=${style}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ posts, current: currentTicker() }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || `Error ${res.status}`);
      aiItems = body.items.map((i) => ({ ...i, use: true }));
      aiDropped = body.dropped.map((d) => ({ ...d, keep: false }));
      renderAi(body.skippedPosts);
      $('ai-status').textContent = `Done: ${aiItems.length} lines proposed.`;
    } catch (err) {
      $('ai-status').textContent = 'AI error: ' + err.message;
    } finally {
      $('ai-run').disabled = false;
    }
  };

  const ORIGIN = { new: 'NEW', updated: 'UPDATED', kept: 'KEPT' };

  function renderAi(skipped = []) {
    const list = $('ai-items');
    list.innerHTML = '';
    aiItems.forEach((it, i) => {
      const li = el('li', 'ai-item' + (it.use ? '' : ' off'));
      const cb = el('input');
      cb.type = 'checkbox';
      cb.checked = it.use;
      cb.title = 'Use this line';
      cb.onchange = () => { it.use = cb.checked; li.classList.toggle('off', !it.use); };
      const body = el('div', 'ai-body');
      const head = el('div', 'ai-head');
      head.append(el('span', 'ai-tag ' + it.origin, ORIGIN[it.origin] || it.origin));
      if (it.note) head.append(el('span', 'muted', it.note));
      const ta = el('textarea');
      ta.rows = 2;
      ta.value = it.text;
      ta.oninput = () => { it.text = ta.value; };
      body.append(head, ta);
      const acts = el('div', 'acts');
      const move = (d) => { [aiItems[i + d], aiItems[i]] = [aiItems[i], aiItems[i + d]]; renderAi(skipped); };
      const up = el('button', 'btn icon', '↑'); up.title = 'Move up'; up.disabled = i === 0; up.onclick = () => move(-1);
      const dn = el('button', 'btn icon', '↓'); dn.title = 'Move down'; dn.disabled = i === aiItems.length - 1; dn.onclick = () => move(1);
      acts.append(up, dn);
      li.append(cb, body, acts);
      list.append(li);
    });

    const dl = $('ai-dropped');
    dl.innerHTML = '';
    for (const d of aiDropped) {
      const li = el('li', 'ai-item dropped');
      const cb = el('input');
      cb.type = 'checkbox';
      cb.checked = d.keep;
      cb.title = 'Keep this line';
      cb.onchange = () => { d.keep = cb.checked; };
      const body = el('div', 'ai-body');
      body.append(el('div', 'muted', d.reason), el('div', 'msg', d.text));
      li.append(cb, body);
      dl.append(li);
    }
    $('ai-dropped-box').hidden = aiDropped.length === 0;

    const sk = $('ai-skipped');
    sk.innerHTML = '';
    for (const s of skipped) sk.append(el('li', 'muted', `Post ${s.post} skipped: ${s.reason}`));
    $('ai-result').hidden = false;
  }

  $('ai-use').onclick = () => {
    const lines = aiItems.filter((i) => i.use).map((i) => i.text.replace(/\s+/g, ' ').trim()).filter(Boolean);
    const kept = aiDropped.filter((d) => d.keep).map((d) => d.text);
    // Lines kept from the drop list go before a closing hashtag line, if there is one.
    const tail = lines.length && /^(#\S+\s*)+$/.test(lines.at(-1)) ? [lines.pop()] : [];
    const all = [...lines, ...kept, ...tail];
    if (!all.length) return alert('Tick at least one line first.');
    setTickerLines(all);
    $('ticker-list').scrollIntoView({ behavior: 'smooth', block: 'center' });
  };
  $('ai-clear').onclick = () => {
    aiItems = [];
    aiDropped = [];
    $('ai-result').hidden = true;
    $('ai-status').textContent = '';
  };
  // ---------- Small DOM helper ----------
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
})();
