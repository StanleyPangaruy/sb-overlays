(() => {
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  if (params.has('preview')) document.body.classList.add('preview-bg');
  // ?only=lowerthird | corner: one part per OBS source (see README).
  if (params.has('only')) document.body.dataset.only = params.get('only');

  // Static mode: published without the Node server (see static/index.html).
  const STATIC = document.body.dataset.mode === 'static';

  const root = document.documentElement;

  // Scale the fixed 1920x1080 canvas to fit whatever window it's shown in (1080p, 720p, ...),
  // centred. Uses the visible area, which some built-in browsers (e.g. on streaming boxes)
  // report differently from innerWidth/innerHeight.
  function fitStage() {
    const vv = window.visualViewport;
    const w = (vv && vv.width) || innerWidth || document.documentElement.clientWidth;
    const h = (vv && vv.height) || innerHeight || document.documentElement.clientHeight;
    const fit = w && h ? Math.min(w / 1920, h / 1080) : 1;
    root.style.setProperty('--fit', fit);
    root.style.setProperty('--fit-x', (w ? (w - 1920 * fit) / 2 : 0) + 'px');
    root.style.setProperty('--fit-y', (h ? (h - 1080 * fit) / 2 : 0) + 'px');
  }
  fitStage();
  addEventListener('resize', fitStage);
  addEventListener('load', fitStage);
  window.visualViewport?.addEventListener('resize', fitStage);
  const lt = $('lt');
  let state = null;

  // ---------- Clock ----------
  let clockFmt = null;
  function buildClockFmt(tz) {
    try {
      clockFmt = new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', hour12: true, timeZone: tz || undefined });
    } catch {
      clockFmt = new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
    }
  }
  function tickClock() {
    if (!clockFmt) return;
    $('clock-text').textContent = clockFmt.format(new Date()).replace(/\s?(AM|PM)$/i, (m) => ' ' + m.trim().toUpperCase());
  }
  setInterval(tickClock, 1000);

  // ---------- Ticker ----------
  const track = $('ticker-track');
  let x = null;          // set on the first frame: just past the right end of the white bar
  let copyWidth = 0;
  let speed = 110;       // px per second
  let lastTs = 0;
  let tickerKey = '';

  function escapeHtml(s) {
    return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function buildTicker(items, sep) {
    const clean = items.map((t) => String(t).replace(/\s+/g, ' ').trim()).filter(Boolean);
    const key = JSON.stringify([clean, sep]);
    if (key === tickerKey) return;
    tickerKey = key;

    if (!clean.length) { track.innerHTML = ''; copyWidth = 0; return; }
    const sepHtml = sep ? `<span class="sep">${escapeHtml(sep)}</span>` : '';
    const one = clean.map((t) => `<span class="item">${escapeHtml(t)}</span>`).join(sepHtml) + sepHtml;

    track.innerHTML = `<span class="copy">${one}</span>`;
    copyWidth = track.firstElementChild.getBoundingClientRect().width;
    // Repeat until the track covers the screen twice so the loop is seamless.
    const reps = Math.max(2, Math.ceil((1920 * 2) / Math.max(copyWidth, 1)));
    track.innerHTML = Array.from({ length: reps }, () => `<span class="copy">${one}</span>`).join('');
    if (x < -copyWidth) x = x % copyWidth;
  }

  function frame(ts) {
    const dt = lastTs ? Math.min((ts - lastTs) / 1000, 0.1) : 0;
    lastTs = ts;
    if (copyWidth > 0) {
      if (x === null) x = track.parentElement.clientWidth || 1920;
      x -= speed * dt;
      if (x <= -copyWidth) x += copyWidth;
      track.style.transform = `translate3d(${x.toFixed(2)}px,0,0)`;
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // ---------- Corner logos (top right) ----------
  // Shows one logo at a time and spins (turns around its vertical axis) to the next
  // every few seconds. Settings: cornerLogos { visible, images: [...], seconds }.
  // Every logo is an <img> in the card, loaded and decoded before the first spin;
  // a spin only changes which one is visible, so the new logo is there at once.
  // (Changing an <img>'s src mid-spin made OBS show the old logo until the new
  // file had loaded again.)
  const corner = $('corner');
  const cornerCard = $('corner-card');
  let cornerKey = '';
  let cornerTimer = null;
  let cornerIndex = 0;
  let cornerImgs = [];

  function spin(from, to, duration, easing) {
    return cornerCard.animate(
      [{ transform: `rotateY(${from}deg)` }, { transform: `rotateY(${to}deg)` }],
      { duration, easing, fill: 'forwards' },
    ).finished;
  }

  function showLogo(i) {
    cornerImgs.forEach((im, n) => im.classList.toggle('on', n === i));
  }

  // One spin at a time: if the page stops drawing (OBS throttles a source that is not
  // on screen), skipped spins must not pile up and then all play at once.
  let spinning = false;
  async function spinTo(i) {
    if (spinning) return;
    spinning = true;
    try {
      await spin(0, 90, 420, 'cubic-bezier(.5,0,.75,0)');   // turn edge-on
      showLogo(i);                                          // swap while it is invisible
      await spin(-90, 0, 560, 'cubic-bezier(.2,.8,.2,1)');  // turn back to face the camera
    } finally {
      spinning = false;
    }
  }

  async function setupCorner(c) {
    const images = (c?.images || []).filter(Boolean);
    const show = Boolean(c?.visible) && images.length > 0;
    const seconds = Math.max(3, Number(c?.seconds) || 8);
    const key = JSON.stringify([show, images, seconds]);
    if (key === cornerKey) return;
    cornerKey = key;

    clearInterval(cornerTimer);
    if (!show) { corner.classList.add('off'); return; }

    const imgs = images.map((src) => {
      const im = new Image();
      im.alt = '';
      im.src = src;
      return im;
    });
    await Promise.all(imgs.map((im) => im.decode().catch(() => {}))); // a broken file is just skipped
    if (key !== cornerKey) return; // settings changed while loading

    cornerImgs = imgs;
    cornerCard.replaceChildren(...imgs);
    cornerIndex = 0;
    showLogo(0);
    corner.classList.remove('off');
    spin(-90, 0, 700, 'cubic-bezier(.2,.8,.2,1)');      // spin in
    if (imgs.length > 1) {
      cornerTimer = setInterval(() => {
        if (spinning) return;
        cornerIndex = (cornerIndex + 1) % imgs.length;
        spinTo(cornerIndex);
      }, seconds * 1000);
    }
  }

  // ---------- Styles ----------
  // ?theme=sb shows the Sangguniang Bayan session style, which has its own settings
  // (server: data/state-sb.json, online: config-sb.json). Without it: the usual style.
  const THEME = /^[a-z0-9-]+$/i.test(params.get('theme') || '') ? params.get('theme').toLowerCase() : '';
  const STYLE = THEME || 'usual';

  // ---------- Render ----------
  function setText(el, text) { if (el.textContent !== text) el.textContent = text; }

  // Long titles shrink (down to 28px) so they fit the red bar instead of being cut off.
  function fitTitle() {
    const el = $('title').parentElement;
    el.style.fontSize = '';
    let size = parseFloat(getComputedStyle(el).fontSize);
    while (el.scrollWidth > el.clientWidth && size > 28) el.style.fontSize = --size + 'px';
  }
  document.fonts?.ready.then(() => state && fitTitle());

  function render(s) {
    const prevTz = state?.timeZone;
    // A ticker built while hidden measures 0px wide: rebuild it once it's shown.
    if (s.tickerVisible && state && !state.tickerVisible) tickerKey = '';
    state = s;

    root.style.setProperty('--bar', s.colors?.bar || '#d7141a');
    root.style.setProperty('--ticker', s.colors?.ticker || '#0c2d6b');
    root.style.setProperty('--clock', s.colors?.clock || '#1d5fc4');

    setText($('live'), s.liveLabel || '');
    $('pipe').classList.toggle('off', !s.liveLabel || !s.title);
    setText($('title'), s.title || '');
    // White bar: the ticker when it's on, otherwise the second line (if any).
    const tickerOn = Boolean(s.tickerVisible);
    const sub = (s.subtitle || '').trim();
    const white = tickerOn || Boolean(sub);
    setText($('subtitle'), sub);
    $('sub').classList.toggle('off', !white);
    $('sub').classList.toggle('ticker-mode', tickerOn);
    root.style.setProperty('--sub-h', white ? '40px' : '0px');
    root.style.setProperty('--seal', white ? '132px' : '110px'); // smaller seal on a single bar

    $('clock').classList.toggle('off', !s.showClock);
    root.style.setProperty('--clock-w', s.showClock ? '232px' : '0px');
    if (!clockFmt || prevTz !== s.timeZone) buildClockFmt(s.timeZone);
    tickClock();
    fitTitle();

    const social = s.social || {};
    let anySocial = false;
    for (const k of ['website', 'youtube', 'facebook', 'instagram']) {
      const el = $('s-' + k);
      const v = (social[k] || '').trim();
      el.classList.toggle('off', !v);
      setText(el.querySelector('.t'), v);
      anySocial ||= Boolean(v);
    }
    $('social').classList.toggle('off', !s.showSocial || !anySocial);

    $('ticker').classList.toggle('off', !s.tickerVisible);
    speed = Number(s.tickerSpeed) || 110;
    buildTicker(s.tickerItems || [], s.tickerSeparator ?? '•');

    const img = $('logo-img');
    const src = STATIC ? (s.logo || 'assets/logo.png') : `/logo?v=${s.logoVersion || 0}`;
    if (img.getAttribute('src') !== src) img.src = src;

    lt.classList.remove('hidden'); // always on; the stream switcher decides when it's seen
    setupCorner(s.cornerLogos);
  }

  // ---------- Live connection ----------
  function connect() {
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?style=${STYLE}`);
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.type === 'state' && (msg.style || 'usual') === STYLE) render(msg.state);
    };
    ws.onclose = () => setTimeout(connect, 1500);
  }

  // ---------- Static mode: settings come from config.json (+ URL overrides) ----------
  // URL overrides for a single OBS source: ?title=...&live=...&ticker=line1&ticker=line2
  function urlOverrides() {
    const o = {};
    if (params.has('title')) o.title = params.get('title');
    if (params.has('live')) o.liveLabel = params.get('live');
    if (params.has('sub')) o.subtitle = params.get('sub');
    if (params.has('ticker')) o.tickerItems = params.getAll('ticker');
    return o;
  }

  // Settings on top of `base`: nested objects (colors, social…) merge, everything else replaces.
  function mergeConfig(base, over) {
    const out = { ...base };
    for (const [k, v] of Object.entries(over || {})) {
      out[k] = v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object'
        ? mergeConfig(base[k], v) : v;
    }
    return out;
  }

  async function fetchText(file) {
    const res = await fetch(file, { cache: 'no-store' });
    if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
    return res.text();
  }

  // Usual style: config.json. Another style (?theme=sb): config-sb.json on top of config.json.
  let configText = '';
  async function loadConfig() {
    try {
      const texts = [await fetchText('config.json')];
      if (THEME) texts.push(await fetchText(`config-${THEME}.json`));
      const joined = texts.join('\u0000');
      if (joined === configText) return; // unchanged since last check
      configText = joined;
      const [base, style] = texts.map((t) => JSON.parse(t));
      render({ visible: true, ...mergeConfig(base, style), ...urlOverrides() });
    } catch (err) {
      console.error('Could not load settings:', err);
    }
  }

  // Wait for fonts so ticker width measurement is accurate.
  (document.fonts?.ready || Promise.resolve()).then(() => {
    if (!STATIC) return connect();
    loadConfig();
    setInterval(loadConfig, 60_000); // pick up a redeploy without refreshing OBS
  });
})();
