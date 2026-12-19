(function () {
  'use strict';
  if (window.__ncsInjected) return;
  window.__ncsInjected = true;

  const DEFAULTS = {
    enabled: true, autoSolve: true, autoSubmit: true, maxRetries: 3,
    minConfidence: 50, prewarm: true,
    charset: 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
    endpoint: '', apiKey: '', showPanel: true
  };

  const PANEL_CSS = `
    :host{all:initial;display:block;position:fixed;right:18px;bottom:18px;z-index:2147483647}
    .p{width:262px;font:13px/1.4 ui-sans-serif,system-ui,-apple-system,Segoe UI,sans-serif;color:#0b1220;
       background:#fff;border:1px solid #d7dde8;border-radius:12px;box-shadow:0 10px 30px rgba(11,42,91,.18);overflow:hidden}
    .hd{display:flex;align-items:center;gap:8px;padding:9px 11px;background:#0b2a5b;color:#fff;font-weight:600}
    .dot{width:7px;height:7px;border-radius:50%;background:#7ee2a8}
    .x{margin-left:auto;cursor:pointer;opacity:.75;font-size:15px;line-height:1}
    .bd{padding:10px 11px}
    .st{font-size:11.5px;color:#5a6b85;min-height:16px;margin-bottom:8px;word-break:break-word}
    .prev{width:100%;height:auto;border-radius:6px;border:1px solid #e3e8f0;background:#fafbfd;margin-bottom:8px;display:block}
    .code{font:600 19px/1.2 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:2px;text-align:center;
          padding:7px;border:1px dashed #c9d3e2;border-radius:7px;background:#f7f9fc;margin-bottom:8px;color:#0b2a5b}
    .row{display:flex;gap:6px;margin-bottom:6px}
    button{flex:1;cursor:pointer;border-radius:7px;border:1px solid #c9d3e2;background:#fff;color:#0b2a5b;
           font:600 12px/1 ui-sans-serif,system-ui,sans-serif;padding:8px 6px}
    button:hover{background:#f2f6fc}
    button.primary{background:#0b2a5b;border-color:#0b2a5b;color:#fff}
    button.primary:hover{background:#123a78}
    button:disabled{opacity:.5;cursor:default}
    .ft{display:flex;justify-content:space-between;padding:0 11px 10px;font-size:10.5px;color:#8894a8}
    label{display:flex;align-items:center;gap:5px;cursor:pointer}
    .err{color:#b02a2a}.ok{color:#14713d}
  `;

  let cfg = { ...DEFAULTS };
  const S = {
    img: null, input: null, btn: null, busy: false, seq: 0, waits: new Map(),
    host: null, root: null, manualImg: null, manualInput: null, lastText: '',
    warm: 'cold', started: false
  };

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const norm = s => (s || '').replace(/\s+/g, ' ').trim();

  function visible(el) {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 6 || r.height < 6) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0';
  }

  function scoreImg(el) {
    const src = (el.currentSrc || el.src || '').toLowerCase();
    const w = el.naturalWidth || el.width || 0;
    const h = el.naturalHeight || el.height || 0;
    let s = 0;
    if (/captcha\.php/.test(src)) s += 140;
    else if (/captcha|securimage|verify|human|rand|image\.php|code/.test(src)) s += 100;
    if (src.startsWith('data:image')) s += 60;
    if (w >= 80 && w <= 640 && h >= 16 && h <= 220) s += 40;
    if (w && h && w / h > 2) s += 20;
    if (/character|human|captcha|picture/i.test(el.alt || el.getAttribute('aria-label') || '')) s += 40;
    if (!w || !h) s -= 40;
    let p = el.parentElement;
    for (let i = 0; i < 3 && p; i++, p = p.parentElement) {
      if (/character|human|captcha|picture/i.test(p.innerText || '')) { s += 50; break; }
    }
    if (visible(el)) s += 20; else s -= 60;
    return s;
  }

  function isDecoy(el) {
    if (el.type === 'hidden' || el.tabIndex === -1) return true;
    const sig = ((el.name || '') + ' ' + (el.id || '') + ' ' + (el.className || '')).toLowerCase();
    return /hp_field|honeypot|(^|\s)hp(\s|$)/.test(sig);
  }

  function textFields() {
    return Array.from(document.querySelectorAll('input[type="text"],input:not([type]),textarea'))
      .filter(el => visible(el) && !isDecoy(el));
  }

  function findInput(img) {
    if (S.manualInput && document.contains(S.manualInput)) return S.manualInput;
    let p = img.parentElement;
    for (let i = 0; i < 4 && p; i++, p = p.parentElement) {
      const c = Array.from(p.querySelectorAll('input[type="text"],input:not([type]),textarea'))
        .filter(el => visible(el) && !isDecoy(el))[0];
      if (c) return c;
    }
    const all = textFields();
    const named = all.find(el => /captcha|code|character|human/i.test(
      (el.name || '') + (el.id || '') + (el.placeholder || '') + (el.getAttribute('aria-label') || '')));
    if (named) return named;
    const sized = all.find(el => [4, 5, 6].includes(el.maxLength));
    if (sized) return sized;
    for (const el of all) {
      if (img.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) return el;
    }
    return all[0] || null;
  }

  function findSubmit(input) {
    const scope = (input && input.form) || document;
    const cands = Array.from(scope.querySelectorAll('button,input[type="submit"],input[type="button"],[role="button"]'))
      .filter(visible);
    return cands.find(b => /verify|submit|continue|confirm|sign\s*in|log\s*in/i.test(norm(b.innerText || b.value || ''))) || null;
  }

  function findRefresh() {
    for (const el of document.querySelectorAll('a,button,[role="button"]')) {
      const t = norm(el.innerText).toLowerCase();
      if (!t || t.length > 45) continue;
      if (/new picture|new image|another picture|refresh|reload|different/i.test(t) && visible(el)) return el;
    }
    return null;
  }

  function detect() {
    if (S.manualImg && document.contains(S.manualImg)) {
      S.img = S.manualImg;
    } else {
      let best = null, bestScore = 0;
      for (const el of [...document.images, ...document.querySelectorAll('canvas')]) {
        const sc = scoreImg(el);
        if (sc > bestScore) { bestScore = sc; best = el; }
      }
      S.img = bestScore >= 80 ? best : null;
    }
    S.input = S.img ? findInput(S.img) : null;
    S.btn = S.input ? findSubmit(S.input) : null;
    if (S.img) S.img.classList.add('ncs-hl');
    return !!S.img;
  }

  function buildPanel() {
    if (S.host || !cfg.showPanel) return;
    const host = document.createElement('div');
    host.id = 'ncs-host';
    const root = host.attachShadow({ mode: 'open' });
    if ('adoptedStyleSheets' in Document.prototype) {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(PANEL_CSS);
      root.adoptedStyleSheets = [sheet];
    }
    root.innerHTML = `
      <div class="p">
        <div class="hd"><span class="dot"></span>Captcha Solver<span class="x" title="Hide">&#215;</span></div>
        <div class="bd">
          <div class="st">Ready.</div>
          <canvas class="prev" width="1" height="1"></canvas>
          <div class="code">------</div>
          <div class="row"><button class="primary" data-a="solve">Solve</button><button data-a="fill">Fill only</button></div>
          <div class="row"><button data-a="new">New picture</button><button data-a="copy">Copy</button></div>
        </div>
        <div class="ft">
          <label><input type="checkbox" data-a="auto" /> auto-submit</label>
          <span class="conf"></span>
        </div>
      </div>`;
    document.documentElement.appendChild(host);
    S.host = host; S.root = root;

    root.querySelector('.x').onclick = () => { host.remove(); S.host = null; };
    root.querySelector('[data-a="solve"]').onclick = () => solve();
    root.querySelector('[data-a="fill"]').onclick = () => { if (S.lastText) fill(S.lastText); };
    root.querySelector('[data-a="new"]').onclick = () => {
      const r = findRefresh();
      if (r) r.click();
      status('New picture requested.');
    };
    root.querySelector('[data-a="copy"]').onclick = () => navigator.clipboard.writeText(S.lastText || '');
    const auto = root.querySelector('[data-a="auto"]');
    auto.checked = cfg.autoSubmit;
    auto.onchange = () => chrome.storage.sync.set({ autoSubmit: auto.checked });
  }

  function status(msg, tone) {
    if (!S.root) return;
    const st = S.root.querySelector('.st');
    st.textContent = msg;
    st.className = 'st' + (tone === 'err' ? ' err' : tone === 'ok' ? ' ok' : '');
  }

  function showCode(text, conf) {
    S.lastText = text || '';
    if (!S.root) return;
    S.root.querySelector('.code').textContent = text || '------';
    S.root.querySelector('.conf').textContent = conf ? Math.round(conf) + '%' : '';
    S.root.querySelector('[data-a="solve"]').disabled = false;
  }

  function grab(el) {
    const w0 = el.naturalWidth || el.width || 0;
    const h0 = el.naturalHeight || el.height || 0;
    if (!w0 || !h0) throw new Error('captcha image not loaded');
    const scale = Math.min(4, Math.max(1, 480 / w0));
    const c = document.createElement('canvas');
    c.width = Math.round(w0 * scale);
    c.height = Math.round(h0 * scale);
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(el, 0, 0, c.width, c.height);
    return c;
  }

  function preview(canvas) {
    if (!S.root) return;
    const p = S.root.querySelector('.prev');
    p.width = canvas.width;
    p.height = canvas.height;
    p.getContext('2d').drawImage(canvas, 0, 0);
  }

  function ocr(dataUrl) {
    const id = 'r' + (++S.seq) + '-' + Date.now();
    return new Promise((res, rej) => {
      S.waits.set(id, { res, rej });
      setTimeout(() => {
        if (S.waits.has(id)) { S.waits.delete(id); rej(new Error('OCR timed out')); }
      }, 70000);
      chrome.runtime.sendMessage({
        type: 'ncs:ocr', id, dataUrl,
        charset: cfg.charset, minConfidence: cfg.minConfidence,
        endpoint: cfg.endpoint, apiKey: cfg.apiKey
      }, () => void chrome.runtime.lastError);
    });
  }

  function warm() {
    if (S.warm !== 'cold' || !cfg.prewarm) return;
    S.warm = 'warming';
    status('Warming OCR engine\u2026');
    chrome.runtime.sendMessage({ type: 'ncs:warm', charset: cfg.charset }, () => void chrome.runtime.lastError);
  }

  chrome.runtime.onMessage.addListener(msg => {
    if (!msg) return;
    if (msg.type === 'ncs:warm-result') {
      S.warm = msg.ok ? 'ready' : 'cold';
      if (!S.busy) {
        if (msg.ok) status('Engine ready.');
        else status('Warm-up failed; first solve will be slower.', 'err');
      }
      return;
    }
    if (msg.type !== 'ncs:ocr-result') return;
    const w = S.waits.get(msg.id);
    if (!w) return;
    S.waits.delete(msg.id);
    msg.error ? w.rej(new Error(msg.error)) : w.res(msg);
  });

  function fill(text) {
    const el = S.input;
    if (!el || !text) return false;
    el.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
    return true;
  }

  function submit() {
    if (S.btn) { S.btn.click(); return true; }
    const f = S.input && S.input.form;
    if (f) { f.requestSubmit ? f.requestSubmit() : f.submit(); return true; }
    return false;
  }

  const cycle = () => {
    try { return JSON.parse(sessionStorage.getItem('ncs_cycle') || 'null'); } catch { return null; }
  };
  const setCycle = o => {
    try { sessionStorage.setItem('ncs_cycle', JSON.stringify(o)); } catch {}
  };

  async function solve(opts) {
    opts = opts || {};
    if (S.busy) return;
    if (!detect()) { buildPanel(); status('No captcha found on this page.', 'err'); return; }
    S.busy = true;
    buildPanel();
    const btn = S.root && S.root.querySelector('[data-a="solve"]');
    if (btn) btn.disabled = true;
    try {
      status('Capturing captcha\u2026');
      const cap = grab(S.img);
      preview(cap);
      const dataUrl = cap.toDataURL('image/png');
      status(S.warm === 'ready' ? 'Solving\u2026' : 'Solving (engine starting)\u2026');
      const res = await ocr(dataUrl);
      const text = (res.text || '').trim();
      showCode(text, res.confidence);
      if (!text) {
        status('No reading. Trying a new picture\u2026', 'err');
        const r = findRefresh();
        if (r) r.click();
        return;
      }
      status('Filled: ' + text, 'ok');
      fill(text);
      if (cfg.autoSubmit && !opts.noSubmit) {
        await sleep(350);
        const c = cycle() || { attempts: 0 };
        setCycle({ attempts: (c.attempts || 0) + 1, ts: Date.now(), text });
        status('Submitting\u2026', 'ok');
        submit();
      }
    } catch (e) {
      status('Error: ' + e.message, 'err');
      if (btn) btn.disabled = false;
    } finally {
      S.busy = false;
    }
  }

  function waitForCaptcha(ms) {
    return new Promise(resolve => {
      if (detect()) return resolve(true);
      let settled = false;
      const done = ok => {
        if (settled) return;
        settled = true;
        obs.disconnect();
        clearTimeout(timer);
        resolve(ok);
      };
      const obs = new MutationObserver(() => { if (detect()) done(true); });
      obs.observe(document.documentElement, {
        childList: true, subtree: true, attributes: true, attributeFilter: ['src']
      });
      const timer = setTimeout(() => done(false), ms);
    });
  }

  document.addEventListener('keydown', e => {
    if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 's' || e.key === 'S')) {
      e.preventDefault();
      solve();
    }
  }, true);

  document.addEventListener('click', e => {
    if (!e.altKey) return;
    const t = e.target;
    if (t.tagName === 'IMG' || t.tagName === 'CANVAS') {
      e.preventDefault();
      e.stopPropagation();
      S.manualImg = t;
      status('Captcha pinned manually.');
      detect();
    } else if (t.tagName === 'INPUT') {
      e.preventDefault();
      e.stopPropagation();
      S.manualInput = t;
      status('Answer field pinned manually.');
      detect();
    }
  }, true);

  async function boot() {
    if (S.started) return;
    S.started = true;
    cfg = { ...DEFAULTS, ...(await chrome.storage.sync.get(null)) };
    if (!cfg.enabled) return;

    chrome.storage.onChanged.addListener(ch => {
      for (const k in ch) cfg[k] = ch[k].newValue;
      if (cfg.showPanel && S.img && !S.host) buildPanel();
      if (!cfg.showPanel && S.host) { S.host.remove(); S.host = null; }
    });

    chrome.runtime.onMessage.addListener(m => { if (m && m.type === 'ncs:solve') solve(); });

    if (!(await waitForCaptcha(20000))) return;
    buildPanel();
    warm();

    const c = cycle();
    if (c && c.attempts > 0 && Date.now() - c.ts < 180000) {
      const max = Number(cfg.maxRetries) || 3;
      if (c.attempts >= max) {
        status('Gave up after ' + c.attempts + ' attempts. Press Solve.', 'err');
        setCycle({ attempts: 0, ts: Date.now() });
        return;
      }
      status('Attempt ' + (c.attempts + 1) + ' of ' + max + ' \u2014 retrying\u2026', 'err');
      await sleep(600);
      solve();
      return;
    }

    if (cfg.autoSolve) solve();
    else status('Captcha found. Press Solve or Alt+S.');
  }

  boot();
})();
