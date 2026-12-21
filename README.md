# happy-OCR

**A Chrome extension and a small trained model that read the 6-character captcha on the NUST AMS verification page, entirely inside your browser.**

[![Download extension](https://img.shields.io/badge/Download-Chrome_extension_(.zip)-2ea44f?style=for-the-badge&logo=googlechrome&logoColor=white)](https://github.com/M-Hamza01/happy-OCR/archive/refs/heads/main.zip)
[![Download model](https://img.shields.io/badge/Download-OCR_model_(.onnx)-1f6feb?style=for-the-badge&logo=onnx&logoColor=white)](https://github.com/asfandkhan8585-cpu/happy-OCR/releases/latest/download/happy-ocr-model.onnx)

Nothing is uploaded anywhere. No account, no API key, no server: the model runs locally on your CPU with WebAssembly.

---

## Who is this for?

- **Students and applicants who log in to the NUST AMS portal** (`ams.nust.edu.pk`) and are tired of retyping a distorted, case-sensitive captcha. The extension reads it and fills the field for you.
- **Developers and researchers** who want a captcha-reading model for this style of distorted text, or a worked example of training a CRNN+CTC recognizer on synthetic data and running it in a browser extension.

This is an independent personal project. It is not affiliated with or endorsed by NUST. See [Responsible use](#responsible-use).

---

## 1. Get the extension

**Version 1.0.2** includes automatic LMS card navigation.

1. Click **Download Chrome extension (.zip)** above to download this fork, or use **Code → Download ZIP**.
2. **Unzip it** anywhere you like. Keep the folder; Chrome loads the extension from it.
3. Open `chrome://extensions` in Chrome (or Edge/Brave) and switch on **Developer mode** (top right).
4. Click **Load unpacked** and select the unzipped repository's `extension` folder (the one that contains `manifest.json`).
5. Sign in to AMS. On the verification step the extension takes over.

That is the whole install, and it is one-time. Chrome does not let you install an unsigned extension by dropping a `.zip` straight onto it, so unzip + *Load unpacked* is the shortest route outside the Chrome Web Store. Needs Chrome 116 or newer.

### Using it

| Action | How |
|---|---|
| Solve now | `Alt+S`, or the **Solve** button in the panel |
| Fill without submitting | **Fill only** |
| Get a new captcha | **New picture** |
| Pin the captcha image or input by hand | `Alt+click` it (if the page layout ever changes) |
| Settings | Toolbar popup: auto-solve, auto-submit, retry limit, minimum confidence, pre-warm |
| Check accuracy without logging in | Popup → **Run self-test** |

Open [LMS](https://lms.nust.edu.pk/my/) directly from your bookmark or shortcut. After AMS verification, the extension automatically selects the LMS service card, including on repeated sign-ins. You can turn this off using **Open LMS automatically** in the popup.

Developers can run the LMS navigation tests with node --test tests/lms-navigation.test.cjs.

If a submit fails, the page reloads with a fresh captcha and the extension tries again, up to the retry limit (default 3).

---

## 2. Get the model on its own

Download `happy-ocr-model.onnx` ([latest release](https://github.com/asfandkhan8585-cpu/happy-OCR/releases/latest)) if you want to use the recognizer without the extension. It is a 6.4 MB ONNX file that runs with `onnxruntime` (Python, Node, browser/WASM, ...).

**Interface**

| | |
|---|---|
| Input `x` | `float32 [1, 3, 64, 200]`, RGB, values `(pixel/255 - 0.5) * 2`, i.e. in `[-1, 1]` |
| Output `y` | `float32 [1, 50, 63]` logits, 50 time steps |
| Classes | `0` = CTC blank, then `1..62` = `a-z`, `A-Z`, `0-9` (in that order) |
| Decoding | Greedy CTC: argmax per step, collapse repeats, drop blanks |

The captcha image is simply resized to 200x64 (bilinear). Python example:

```python
import numpy as np, onnxruntime as ort
from PIL import Image

CH = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
sess = ort.InferenceSession("happy-ocr-model.onnx")

img = Image.open("captcha.png").convert("RGB").resize((200, 64), Image.BILINEAR)
x = ((np.asarray(img, dtype=np.float32) / 255 - 0.5) * 2).transpose(2, 0, 1)[None]
ids = sess.run(None, {"x": x})[0][0].argmax(-1)

text, prev = "", 0
for k in ids:
    if k and k != prev:
        text += CH[k - 1]
    prev = k
print(text)
```

---

## The model at a glance

| | |
|---|---|
| **File size** | **6.4 MB** (`happy-ocr-model.onnx`) |
| Parameters | 1.6 million |
| Type | CNN + bidirectional GRU, trained with CTC loss (a CRNN) |
| Trained on | ~1.7 million synthetic captchas generated on the fly, from random initialization |
| Training time | about 1.3 hours on one laptop GPU (RTX 4050) |
| Accuracy | 84% on synthetic test captchas, 11 of 22 on real screenshots (details below) |

Full write-up, including the training setup, the layout bug I found and fixed, and the training curve: **[docs/TRAINING.md](docs/TRAINING.md)**.

---

## What kind of captcha does the model read?

The AMS verification captcha: **6 characters, case-sensitive, letters and digits** (`a-z A-Z 0-9`), drawn as:

- bold, **rotated** glyphs in muted dark colors (maroon, navy, olive, dark green, slate), each letter a different color, often **touching or overlapping**;
- **thick dark wavy lines drawn across the letters**, as dark as the text itself;
- pastel curves, straight lines and rings, plus hundreds of **speckle dots**;
- text that sits in the left ~60% of a tinted, low-resolution image.

Examples (model output in the table below):

| | | |
|:-:|:-:|:-:|
| ![sample 1](docs/samples/sample-1.png) | ![sample 2](docs/samples/sample-2.png) | ![sample 3](docs/samples/sample-3.png) |
| `adfHRY` | `GT3aR2` | `FayDGL` |

All three are read correctly. Lookalike characters are the usual trouble: `i`/`j`/`I`/`l`, `n`/`h`, `Y`/`y`, `r`/`T`. Some captchas are still misread (see the numbers below), which is why the extension retries.

It is built for this one captcha style. It will not read arbitrary text, other sites' captchas, or captchas with a different font/layout.

---

## How the model was trained

(Short version here; the complete record is in [docs/TRAINING.md](docs/TRAINING.md).)

**No labelled dataset exists for this captcha, so the training data is generated.** `train/gen.py` draws fresh synthetic captchas that imitate the real ones: random 6-character strings, six bold fonts, rotation up to ±32°, per-letter muted dark colors, tinted backgrounds, pastel clutter, 2-4 thick dark Bezier lines drawn over the text, 250-600 speckle dots, and random down-scaling and blur to match the pixelated look. Every training step sees brand-new images, so there is no fixed dataset to memorize.

**Network** (`train/train.py`, 1.6 M parameters): 6 convolution layers with batch-norm (3→32→64→128→128→192→192) that shrink the image to 4x50 features, a linear layer, a 2-layer bidirectional GRU, and a 63-way output trained with **CTC loss** (so no per-character boxes are needed).

**Training**: AdamW, one-cycle learning rate peaking at 2e-3, batch size 128, on a single laptop GPU (RTX 4050). The model started from random weights; it is not a fine-tune of PaddleOCR, Tesseract or any other OCR model.

**What went wrong first, and the fix.** My first generator spread the six letters across the whole image width. The model scored 80% on its own synthetic images and **0 of 22** on real screenshots: it read the first few letters fine and invented the rest. Looking at real captchas showed the text only covers the left ~60% of the image, with tighter spacing. After fixing the layout and training 10,000 more steps from those weights, real-screenshot accuracy went from 0 to about half.

### Results

| Test | Result |
|---|---|
| 500 held-out synthetic captchas | **84%** exact-match (all 6 characters right) |
| 22 real AMS captcha screenshots | **11 / 22 (50%)** exact-match |
| Off-the-shelf PaddleOCR PP-OCRv5, same kind of screenshots | 1 of the 4 I could label with certainty (and it needed hand-built image cleaning) |
| Author's own use on the live site | Informal: reliable so far. Not a measured benchmark |

Be careful with those numbers: 18 of the 22 real labels are my own reading of the screenshots, so a few "errors" may be my mistakes, and I tuned the generator while looking at those same screenshots, so new captchas may score differently. The extension retries on failure, so a ~50% single-try rate still gives a good chance within three tries. Run the in-extension self-test to check it on your machine.

### Why it is original

- The weights are trained from scratch in this repo, on data from this repo's own captcha generator. They are not copied or fine-tuned from another OCR model.
- The CRNN+CTC architecture is standard; what is new is the generator that reproduces *this* captcha family and the model that results. General OCR engines are trained on natural text and fail on rotated, overlapping, line-struck glyphs like these.
- The extension tries the custom model first and keeps a bundled PaddleOCR recognizer (PP-OCRv5, via ONNX Runtime Web) as a fallback for low-confidence reads.

### Retrain it

```bash
pip install -r train/requirements.txt
python train/gen.py                 # writes sheet.png: a contact sheet of generated samples
python train/train.py 10000         # trains, writes captcha.onnx
python train/train.py 10000 ckpt.pt # same, starting from an earlier checkpoint
```

Optional: put real captcha screenshots in `train/real/` (or set `REAL_DIR`) to print a real-image score during training; the filenames and labels are listed at the top of `train.py`. `gen.py` uses DejaVu Sans Bold (from matplotlib) plus Verdana/Arial/Tahoma/Trebuchet/Segoe UI Bold when they exist on the machine. The released model used all six.

To ship a new model, copy `captcha.onnx` to `extension/vendor/captcha.onnx` and run `python scripts/build_release.py`.

---

## Privacy and how it works

- The captcha is read from the page by a content script, passed to an offscreen extension document, and recognized there by ONNX Runtime Web. No network request is made for OCR.
- Content scripts run on AMS and the extension observes LMS dashboard navigation to select the correct service card.
- Privacy policy: [PRIVACY.md](PRIVACY.md).
- There is no remote-OCR option: the extension has no way to send images to a server.

More design notes (the page's strict CSP, why an offscreen document is used) are in [`extension/README.md`](extension/README.md).

## Repository layout

```
extension/   the Chrome extension (what the release zip contains)
  vendor/      captcha.onnx (custom model), rec.onnx + dict.txt (PaddleOCR), onnxruntime-web
train/       synthetic captcha generator and training script
docs/samples/  example captchas used above
scripts/     build_release.py builds the two release downloads
```

## Responsible use

Use this for your own login on a portal you are allowed to use, to save yourself typing. Do not use it to mass-submit requests, to get around rate limits, or against accounts that are not yours, and follow the portal's terms. The author takes no responsibility for misuse.

## License

[MIT](LICENSE). Bundled third-party files (PaddleOCR PP-OCRv5 model: Apache-2.0, ONNX Runtime Web: MIT) keep their own licenses; see [`extension/vendor/NOTICE.txt`](extension/vendor/NOTICE.txt).
