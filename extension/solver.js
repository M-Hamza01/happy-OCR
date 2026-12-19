/*
 * Runs as an OFFSCREEN document: own CSP, unaffected by the host page's
 * `default-src 'none'`. OCR = PaddleOCR PP-OCRv5 English recognizer (ONNX)
 * on onnxruntime-web (WASM, single thread), all bundled in vendor/.
 * Only the recognizer is used: a captcha is one text line, so no detector.
 */
const VENDOR = chrome.runtime.getURL('vendor/');
const DEFAULT_CHARSET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const REC_H = 48; // PP-OCRv5 rec input height

let enginePromise = null;

function loadScript(src) {
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = res;
    s.onerror = () => rej(new Error('cannot load ' + src));
    document.head.appendChild(s);
  });
}

function getEngine() {
  if (!enginePromise) {
    enginePromise = (async () => {
      if (!window.ort) await loadScript(VENDOR + 'ort.wasm.min.js');
      ort.env.wasm.wasmPaths = VENDOR;
      ort.env.wasm.numThreads = 1; // extension pages are not cross-origin isolated
      const [model, dict] = await Promise.all([
        fetch(VENDOR + 'rec.onnx').then(r => r.arrayBuffer()),
        fetch(VENDOR + 'dict.txt').then(r => r.text())
      ]);
      const session = await ort.InferenceSession.create(new Uint8Array(model), { executionProviders: ['wasm'] });
      // CTC classes: 0 = blank, then dict lines, then space
      const chars = ['', ...dict.split(/\r?\n/).filter(l => l !== ''), ' '];
      return { session, chars };
    })().catch(e => { enginePromise = null; throw e; });
  }
  return enginePromise;
}

// Custom CRNN+CTC model trained on synthetic copies of this captcha (train/ in the repo).
// Input 1x3x64x200 RGB in [-1,1]; output 1xTx63 logits, class 0 = blank, then CUSTOM_CHARS.
const CUSTOM_CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
let customPromise = null;

function getCustom() {
  if (!customPromise) {
    customPromise = (async () => {
      if (!window.ort) await loadScript(VENDOR + 'ort.wasm.min.js');
      ort.env.wasm.wasmPaths = VENDOR;
      ort.env.wasm.numThreads = 1;
      const model = await fetch(VENDOR + 'captcha.onnx').then(r => r.arrayBuffer());
      return ort.InferenceSession.create(new Uint8Array(model), { executionProviders: ['wasm'] });
    })().catch(e => { customPromise = null; throw e; });
  }
  return customPromise;
}

async function recognizeCustom(session, img, charset) {
  const W = 200, H = 64;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const cx = c.getContext('2d', { willReadFrequently: true });
  cx.imageSmoothingQuality = 'high';
  cx.drawImage(img, 0, 0, W, H);
  const px = cx.getImageData(0, 0, W, H).data, plane = W * H, data = new Float32Array(3 * plane);
  for (let p = 0, i = 0; p < plane; p++, i += 4) {
    data[p] = (px[i] / 255 - 0.5) * 2;
    data[plane + p] = (px[i + 1] / 255 - 0.5) * 2;
    data[2 * plane + p] = (px[i + 2] / 255 - 0.5) * 2;
  }
  const out = await session.run({ x: new ort.Tensor('float32', data, [1, 3, H, W]) });
  const t = out[session.outputNames[0]];
  const [, T, C] = t.dims, d = t.data;
  let text = '', prev = 0, sum = 0, n = 0;
  for (let i = 0; i < T; i++) {
    let mx = -Infinity;
    for (let k = 0; k < C; k++) mx = Math.max(mx, d[i * C + k]);
    let tot = 0, best = 0, bv = -Infinity;
    for (let k = 0; k < C; k++) {
      const e = Math.exp(d[i * C + k] - mx);
      tot += e;
      if ((k === 0 || charset.includes(CUSTOM_CHARS[k - 1])) && e > bv) { bv = e; best = k; }
    }
    if (best !== 0 && best !== prev) { text += CUSTOM_CHARS[best - 1]; sum += bv / tot; n++; }
    prev = best;
  }
  return { text, confidence: n ? (sum / n) * 100 : 0 };
}

async function recognize(eng, canvas, charset) {
  const w = Math.min(640, Math.max(REC_H, Math.round(canvas.width * REC_H / canvas.height)));
  const c = document.createElement('canvas');
  c.width = w; c.height = REC_H;
  const cx = c.getContext('2d', { willReadFrequently: true });
  cx.fillStyle = '#fff'; cx.fillRect(0, 0, w, REC_H);
  cx.drawImage(canvas, 0, 0, w, REC_H);
  const px = cx.getImageData(0, 0, w, REC_H).data;
  const plane = w * REC_H, data = new Float32Array(3 * plane);
  for (let p = 0, i = 0; p < plane; p++, i += 4) { // BGR, (v/255-0.5)/0.5
    data[p] = (px[i + 2] / 255 - 0.5) * 2;
    data[plane + p] = (px[i + 1] / 255 - 0.5) * 2;
    data[2 * plane + p] = (px[i] / 255 - 0.5) * 2;
  }
  const out = await eng.session.run({ [eng.session.inputNames[0]]: new ort.Tensor('float32', data, [1, 3, REC_H, w]) });
  const t = out[eng.session.outputNames[0]];
  const [, T, C] = t.dims, d = t.data;
  const allow = new Uint8Array(C);
  for (let k = 1; k < C; k++) if (charset.includes(eng.chars[k]) && eng.chars[k] !== ' ') allow[k] = 1;
  let text = '', prev = -1, sum = 0, n = 0;
  for (let i = 0; i < T; i++) {
    let best = 0, bv = -Infinity, tot = 0;
    for (let k = 0; k < C; k++) {
      const v = d[i * C + k];
      tot += v;
      if ((k === 0 || allow[k]) && v > bv) { bv = v; best = k; }
    }
    // model emits probabilities; if it ever emits logits, scale by the row sum
    const prob = tot > 0.5 && tot < 1.5 ? bv : bv / (tot || 1);
    if (best !== 0 && best !== prev) { text += eng.chars[best]; sum += prob; n++; }
    prev = best;
  }
  return { text, confidence: n ? (sum / n) * 100 : 0 };
}

function toCanvas(img, scale) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.width * scale));
  c.height = Math.max(1, Math.round(img.height * scale));
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, c.width, c.height);
  return c;
}

function stripRuns(mask, W, H, maxRun) {
  for (let y = 0; y < H; y++) {
    let run = 0;
    for (let x = 0; x <= W; x++) {
      const on = x < W && mask[y * W + x];
      if (on) run++;
      else {
        if (run >= maxRun) for (let i = x - run; i < x; i++) mask[y * W + i] = 0;
        run = 0;
      }
    }
  }
  for (let x = 0; x < W; x++) {
    let run = 0;
    for (let y = 0; y <= H; y++) {
      const on = y < H && mask[y * W + x];
      if (on) run++;
      else {
        if (run >= maxRun) for (let i = y - run; i < y; i++) mask[i * W + x] = 0;
        run = 0;
      }
    }
  }
}

function dilate(mask, W, H) {
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!mask[y * W + x]) continue;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx >= 0 && ny >= 0 && nx < W && ny < H) out[ny * W + nx] = 1;
        }
      }
    }
  }
  return out;
}

// Morphological opening with a (2r+1) square window (separable erode then dilate).
// Glyph strokes are thick; noise lines and speckles are thinner than the window and vanish.
function open(mask, W, H, r) {
  const pass = (src, horiz, want) => {
    const out = new Uint8Array(src.length);
    const n = horiz ? W : H, m = horiz ? H : W;
    for (let j = 0; j < m; j++) {
      for (let i = 0; i < n; i++) {
        let v = want ? 0 : 1;
        for (let d = -r; d <= r; d++) {
          const k = i + d;
          const b = k < 0 || k >= n ? 0 : src[horiz ? j * W + k : k * W + j];
          if (want ? b : !b) { v = want ? 1 : 0; break; }
        }
        out[horiz ? j * W + i : i * W + j] = v;
      }
    }
    return out;
  };
  let m = pass(pass(mask, true, 0), false, 0);
  return pass(pass(m, true, 1), false, 1);
}

function buildVariants(img) {
  const base = toCanvas(img, 4);
  const W = base.width, H = base.height;
  const ctx = base.getContext('2d', { willReadFrequently: true });
  const src = ctx.getImageData(0, 0, W, H).data;
  const maxRun = Math.max(10, Math.round(W * 0.07));

  const rules = [
    { name: 'open-a', open: 2.1, test: (r, g, b, l) => l < 170 },
    { name: 'open-b', open: 2.3, test: (r, g, b, l) => l < 150 },
    { name: 'lum-sat', strip: true, dilate: true, test: (r, g, b, l, s) => l < 135 && s < 0.52 },
    { name: 'red', strip: true, dilate: true, test: (r, g, b, l) => r < 108 },
    { name: 'dark', strip: false, dilate: true, test: (r, g, b, l) => Math.min(r, g, b) < 95 },
    { name: 'lum-tight', strip: true, dilate: false, test: (r, g, b, l, s) => l < 112 && s < 0.45 }
  ];

  const out = [{ name: 'raw', canvas: base }];
  for (const rule of rules) {
    let mask = new Uint8Array(W * H);
    for (let i = 0, p = 0; i < src.length; i += 4, p++) {
      const r = src[i], g = src[i + 1], b = src[i + 2];
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      const s = mx === 0 ? 0 : (mx - mn) / mx;
      if (rule.test(r, g, b, l, s)) mask[p] = 1;
    }
    if (rule.open) mask = open(mask, W, H, Math.round(rule.open * 4));
    if (rule.strip) stripRuns(mask, W, H, maxRun);
    if (rule.dilate) mask = dilate(mask, W, H);

    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const cx = c.getContext('2d');
    const id = cx.createImageData(W, H);
    for (let p = 0, i = 0; p < mask.length; p++, i += 4) {
      const v = mask[p] ? 0 : 255;
      id.data[i] = id.data[i + 1] = id.data[i + 2] = v;
      id.data[i + 3] = 255;
    }
    cx.putImageData(id, 0, 0);
    out.push({ name: rule.name, canvas: c });
  }
  return out;
}

function normalise(text, charset) {
  const set = new Set(charset.split(''));
  return (text || '').replace(/\s+/g, '').split('').filter(ch => set.has(ch)).join('');
}

function score(text, conf) {
  let s = conf || 0;
  if (text.length === 6) s += 25;
  if (/^[A-Za-z0-9]{6}$/.test(text)) s += 10;
  s -= Math.abs(text.length - 6) * 12;
  return s;
}

async function runLocal(dataUrl, charset) {
  const set = charset || DEFAULT_CHARSET;

  const img = new Image();
  await new Promise((res, rej) => {
    img.onload = res;
    img.onerror = () => rej(new Error('cannot decode captcha image'));
    img.src = dataUrl;
  });

  let best = { text: '', confidence: 0, score: -1e9, variant: '', engine: '' };
  try {
    const r = await recognizeCustom(await getCustom(), img, set);
    best = { ...r, score: score(r.text, r.confidence), variant: 'custom', engine: 'custom-crnn' };
    if (r.text.length === 6 && r.confidence >= 75) return best;
  } catch (e) { /* custom model missing or failed: fall back to PaddleOCR */ }

  const eng = await getEngine();
  for (const v of buildVariants(img)) {
    const r = await recognize(eng, v.canvas, set);
    const sc = score(r.text, r.confidence);
    if (sc > best.score) best = { ...r, score: sc, variant: v.name, engine: 'paddleocr-onnx' };
    if (r.text.length === 6 && r.confidence > 90) break;
  }

  return { text: best.text, confidence: best.confidence, variant: best.variant, engine: best.engine };
}

async function runRemote(endpoint, apiKey, dataUrl, charset) {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: 'Bearer ' + apiKey } : {}) },
    body: JSON.stringify({ image: dataUrl, charset, mode: 'captcha' })
  });
  if (!res.ok) throw new Error('OCR endpoint HTTP ' + res.status);
  const j = await res.json();
  return {
    text: normalise(j.text || j.result || j.data || '', charset),
    confidence: Number(j.confidence) || 0,
    variant: 'remote', engine: 'remote'
  };
}

chrome.runtime.onMessage.addListener(msg => {
  if (!msg) return;

  if (msg.target === 'offscreen' && msg.type === 'ncs:warm') {
    getCustom().catch(() => getEngine())
      .then(() => chrome.runtime.sendMessage(
        { target: 'bg', type: 'ncs:warm-result', ok: true }, () => void chrome.runtime.lastError))
      .catch(e => chrome.runtime.sendMessage(
        { target: 'bg', type: 'ncs:warm-result', ok: false, error: e.message }, () => void chrome.runtime.lastError));
    return;
  }

  if (msg.target !== 'offscreen' || msg.type !== 'ncs:ocr') return;

  (async () => {
    let out;
    try {
      if (msg.endpoint) {
        try { out = await runRemote(msg.endpoint, msg.apiKey, msg.dataUrl, msg.charset); }
        catch { out = await runLocal(msg.dataUrl, msg.charset); }
      } else {
        out = await runLocal(msg.dataUrl, msg.charset);
      }
    } catch (e) {
      out = { error: e.message || 'OCR failed' };
    }
    chrome.runtime.sendMessage(
      { target: 'bg', type: 'ncs:ocr-result', id: msg.id, ...out }, () => void chrome.runtime.lastError);
  })();
});

document.getElementById('state').textContent = 'ready';
