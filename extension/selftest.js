const CHARSET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const ALNUM = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
const waits = new Map();
let seq = 0;

chrome.runtime.onMessage.addListener(msg => {
  if (!msg || msg.type !== 'ncs:ocr-result') return;
  const w = waits.get(msg.id);
  if (!w) return;
  waits.delete(msg.id);
  w(msg);
});

function solve(dataUrl) {
  const id = ++seq;
  return new Promise(res => {
    waits.set(id, res);
    chrome.runtime.sendMessage({
      type: 'ncs:ocr', id, dataUrl, charset: CHARSET,
      minConfidence: 0, endpoint: '', apiKey: ''
    });
    setTimeout(() => { if (waits.has(id)) { waits.delete(id); res({ error: 'timeout' }); } }, 70000);
  });
}

function draw(text) {
  const c = document.createElement('canvas');
  c.width = 220; c.height = 64;
  const x = c.getContext('2d');
  x.fillStyle = '#fff';
  x.fillRect(0, 0, c.width, c.height);
  x.font = 'bold 34px Georgia, serif';
  x.textBaseline = 'middle';
  for (let i = 0; i < text.length; i++) {
    x.save();
    x.translate(22 + i * 30, 34 + (Math.random() * 8 - 4));
    x.rotate((Math.random() - 0.5) * 0.5);
    x.fillStyle = 'rgb(' + (25 + Math.random() * 25 | 0) + ',' +
      (40 + Math.random() * 25 | 0) + ',' + (95 + Math.random() * 35 | 0) + ')';
    x.fillText(text[i], 0, 0);
    x.restore();
  }
  const colors = ['#7fd3a0', '#f2a6d0', '#8fd8e8', '#c9c0f0'];
  for (let i = 0; i < 5; i++) {
    x.strokeStyle = colors[i % colors.length];
    x.lineWidth = 1.4;
    x.beginPath();
    x.moveTo(Math.random() * 40, Math.random() * 64);
    x.bezierCurveTo(70, Math.random() * 64, 150, Math.random() * 64,
      200 + Math.random() * 20, Math.random() * 64);
    x.stroke();
  }
  for (let i = 0; i < 90; i++) {
    x.fillStyle = colors[i % colors.length];
    x.fillRect(Math.random() * 220, Math.random() * 64, 1.4, 1.4);
  }
  return c;
}

document.getElementById('go').onclick = async () => {
  const box = document.getElementById('cases');
  box.innerHTML = '';
  document.getElementById('sum').textContent = 'Running...';
  let pass = 0, done = 0;
  const t0 = performance.now();

  for (let n = 0; n < 5; n++) {
    let truth = '';
    for (let i = 0; i < 6; i++) truth += ALNUM[Math.random() * ALNUM.length | 0];
    const canvas = draw(truth);

    const row = document.createElement('div');
    row.className = 'case';
    const lbl = document.createElement('div');
    lbl.className = 'meta';
    lbl.textContent = 'case ' + (n + 1);
    row.appendChild(lbl);
    row.appendChild(canvas);

    const out = document.createElement('div');
    out.className = 'out wait';
    out.textContent = '...';
    row.appendChild(out);
    box.appendChild(row);

    const res = await solve(canvas.toDataURL('image/png'));
    done++;
    const got = (res && res.text) || '';
    const ok = got.toLowerCase() === truth.toLowerCase();
    if (ok) pass++;

    out.className = 'out ' + (ok ? 'ok' : 'bad');
    out.textContent = got || '(empty)';
    const m = document.createElement('div');
    m.className = 'meta';
    m.textContent = 'truth ' + truth + ' / ' + Math.round((res && res.confidence) || 0) + '%';
    row.appendChild(m);
  }

  const secs = ((performance.now() - t0) / 1000).toFixed(1);
  document.getElementById('sum').textContent = pass + '/' + done + ' exact matches in ' + secs + 's';
};
