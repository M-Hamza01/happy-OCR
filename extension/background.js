importScripts('lms-background.js');

/*
 * Owns the offscreen OCR document, routes OCR traffic, pre-warms the engine.
 * The page sends `default-src 'none'` with no frame-src, so an in-page iframe
 * is refused; an offscreen document has its own CSP.
 */
const OFFSCREEN_URL = 'solver.html';
const OCR_TIMEOUT_MS = 60000;
const DEFAULTS = {
  enabled: true, autoSolve: true, autoSubmit: true, autoOpenLms: true, maxRetries: 3,
  minConfidence: 50, prewarm: true,
  charset: 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
  showPanel: true
};

const pending = new Map();
let creating = null;
let warmState = 'cold';
let warmRun = null;

chrome.runtime.onInstalled.addListener(async () => {
  const cur = await chrome.storage.sync.get(null);
  await chrome.storage.sync.set({ ...DEFAULTS, ...cur });
});

async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument()) return;
  if (creating) return creating;
  creating = chrome.offscreen.createDocument({
    url: OFFSCREEN_URL,
    reasons: ['WORKERS'],
    justification: 'Run the bundled PaddleOCR (ONNX Runtime WASM) engine to read the captcha.'
  }).finally(() => { creating = null; });
  return creating;
}

async function warmEngine(charset) {
  try {
    if (!(await chrome.offscreen.hasDocument())) warmState = 'cold';
    if (warmState === 'ready') return true;
    if (warmRun) return warmRun;
    warmState = 'warming';
    warmRun = (async () => {
      await ensureOffscreen();
      await chrome.runtime.sendMessage({ target: 'offscreen', type: 'ncs:warm', charset });
      return true;
    })();
    try {
      return await warmRun;
    } finally {
      warmRun = null;
    }
  } catch {
    warmState = 'cold';
    return false;
  }
}

function send(tabId, payload) {
  if (tabId == null) return;
  chrome.tabs.sendMessage(tabId, payload, () => void chrome.runtime.lastError);
}

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!msg) return;

  if (msg.type === 'ncs:warm' && msg.target !== 'offscreen') {
    const tabId = sender.tab && sender.tab.id;
    warmEngine(msg.charset).then(ok => send(tabId, { type: 'ncs:warm-result', ok }));
    return;
  }

  if (msg.type === 'ncs:warm-result' && msg.target === 'bg') {
    warmState = msg.ok ? 'ready' : 'cold';
    return;
  }

  if (msg.type === 'ncs:ocr' && msg.target !== 'offscreen') {
    const tabId = sender.tab && sender.tab.id;
    const id = msg.id;
    pending.set(id, tabId);
    setTimeout(() => {
      if (!pending.has(id)) return;
      pending.delete(id);
      send(tabId, { type: 'ncs:ocr-result', id, error: 'OCR timed out' });
    }, OCR_TIMEOUT_MS);

    ensureOffscreen()
      .then(() => chrome.runtime.sendMessage({ ...msg, target: 'offscreen' }))
      .catch(e => {
        if (!pending.has(id)) return;
        pending.delete(id);
        send(tabId, { type: 'ncs:ocr-result', id, error: 'engine unavailable: ' + e.message });
      });
    return;
  }

  if (msg.type === 'ncs:ocr-result' && msg.target === 'bg') {
    const tabId = pending.get(msg.id);
    pending.delete(msg.id);
    send(tabId, { type: 'ncs:ocr-result', id: msg.id, text: msg.text, confidence: msg.confidence, error: msg.error });
  }
});
