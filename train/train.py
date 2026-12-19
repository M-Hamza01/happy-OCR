import os, sys, time, random
import numpy as np, torch, torch.nn as nn, torch.nn.functional as F
from PIL import Image
from torch.utils.data import IterableDataset, DataLoader
import gen

CH = gen.CHARS
E = os.environ.get("REAL_DIR", "real/")  # folder of real captcha screenshots (optional)
REAL = {  # crop box, label (None = label unsure; printed only)
    "img": ((12, 20, 486, 176), "jMYLRr"), "img_1": ((14, 19, 487, 176), "adfHRY"),
    "img_2": ((12, 10, 486, 166), None), "img_3": ((16, 14, 490, 170), None),
    "img_4": ((22, 16, 495, 172), "JDym3T"), "img_5": ((12, 13, 487, 169), "EnDeeR")}


class Net(nn.Module):
    def __init__(self):
        super().__init__()
        def blk(i, o): return [nn.Conv2d(i, o, 3, padding=1, bias=False), nn.BatchNorm2d(o), nn.ReLU(True)]
        self.cnn = nn.Sequential(*blk(3, 32), nn.MaxPool2d(2), *blk(32, 64), nn.MaxPool2d(2),
                                 *blk(64, 128), *blk(128, 128), nn.MaxPool2d((2, 1)),
                                 *blk(128, 192), *blk(192, 192), nn.MaxPool2d((2, 1)))
        self.proj = nn.Linear(192 * 4, 256)
        self.rnn = nn.GRU(256, 128, num_layers=2, bidirectional=True, batch_first=True, dropout=0.1)
        self.out = nn.Linear(256, len(CH) + 1)

    def forward(self, x):  # x: B,3,64,200 in [-1,1]
        f = self.cnn(x)                      # B,192,4,50
        b, c, h, w = f.shape
        f = f.permute(0, 3, 1, 2).reshape(b, w, c * h)
        f, _ = self.rnn(F.relu(self.proj(f)))
        return self.out(f)                   # B,T,C  (logits)


class DS(IterableDataset):
    def __iter__(self):
        wi = torch.utils.data.get_worker_info()
        random.seed((wi.id if wi else 0) * 7919 + int(time.time() * 1000) % 100000)
        while True:
            im, t = gen.render()
            yield torch.from_numpy(im.copy()), torch.tensor([CH.index(c) + 1 for c in t])


def prep(u8):  # B,H,W,3 uint8 -> B,3,H,W float
    return (u8.permute(0, 3, 1, 2).float() / 255 - .5) * 2


def decode(logits):
    out = []
    for row in logits.argmax(-1).cpu().numpy():
        s, p = "", 0
        for k in row:
            if k != p and k != 0: s += CH[k - 1]
            p = k
        out.append(s)
    return out


MINE = {6: 'aJYtr2', 7: 'yLFbNY', 8: 'eE2Erg', 9: 'drENgE', 10: 'YLATrF', 11: '2bETjY', 12: 'FgRkB', 13: 'YyIYg7',
        14: '7mT2Rn', 15: 'Dd2e3Y', 16: 'GT3aR2', 17: 'FayDGL', 18: 'Gf53eN', 19: 'F3rffB', 20: '2ltgGA',
        21: 'j7RrTe', 22: 'nYabL7', 23: 'fTjAHm'}


def real_set():
    xs, ls = [], []
    for k, (box, lab) in REAL.items():
        im = Image.open(E + k + ".png").convert("RGB").crop(box).resize((gen.W, gen.H), Image.BILINEAR)
        xs.append(np.asarray(im)); ls.append(lab)
    for i, lab in MINE.items():
        im = Image.open(f"{E}img_{i}.png").convert("RGB"); w, h = im.size
        xs.append(np.asarray(im.crop((8, 8, w - 8, h - 50)).resize((gen.W, gen.H), Image.BILINEAR))); ls.append(lab)
    return torch.from_numpy(np.stack(xs)), ls


if __name__ == "__main__":
    steps = int(sys.argv[1]) if len(sys.argv) > 1 else 30000
    dev = "cuda"
    net = Net().to(dev)
    if len(sys.argv) > 2: net.load_state_dict(torch.load(sys.argv[2]))
    print("params", sum(p.numel() for p in net.parameters()))
    dl = DataLoader(DS(), batch_size=128, num_workers=10, prefetch_factor=4, persistent_workers=True)
    opt = torch.optim.AdamW(net.parameters(), 2e-3, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, 2e-3, total_steps=steps, pct_start=.1)
    ctc = nn.CTCLoss(blank=0, zero_infinity=True)
    random.seed(123)
    val = [gen.render() for _ in range(500)]
    vx = torch.from_numpy(np.stack([v[0] for v in val])); vt = [v[1] for v in val]
    HAVE_REAL = os.path.isdir(E)
    rx, rl = real_set() if HAVE_REAL else (torch.zeros(1, gen.H, gen.W, 3, dtype=torch.uint8), [None])
    t0 = time.time(); it = iter(dl)
    for step in range(1, steps + 1):
        x, y = next(it)
        x = prep(x).to(dev); y = y.to(dev)
        net.train()
        lp = net(x).log_softmax(-1).permute(1, 0, 2)
        loss = ctc(lp, y, torch.full((x.shape[0],), lp.shape[0], dtype=torch.long), torch.full((x.shape[0],), 6, dtype=torch.long))
        opt.zero_grad(); loss.backward(); nn.utils.clip_grad_norm_(net.parameters(), 5); opt.step(); sched.step()
        if step % 500 == 0:
            net.eval()
            with torch.no_grad():
                sv = decode(net(prep(vx).to(dev)))
                rr = decode(net(prep(rx).to(dev)))
            acc = np.mean([a == b for a, b in zip(sv, vt)])
            rok = sum(a == b for a, b in zip(rr, rl) if b)
            print(f"step {step} loss {loss.item():.3f} synth {acc:.3f} real {rok}/{sum(1 for b in rl if b)} {rr[:6]} {time.time()-t0:.0f}s", flush=True)
            torch.save(net.state_dict(), "ckpt.pt")
    net.eval().cpu()
    torch.onnx.export(net, torch.zeros(1, 3, gen.H, gen.W), "captcha.onnx", input_names=["x"], output_names=["y"],
                      opset_version=17, dynamo=False)
    print("exported")
