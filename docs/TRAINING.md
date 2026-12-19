# How the model was trained

This is the full record of how `happy-ocr-model.onnx` (`extension/vendor/captcha.onnx`) was made. Everything here can be reproduced with the code in [`train/`](../train).

## The model at a glance

| | |
|---|---|
| File | `happy-ocr-model.onnx` |
| **Size on disk** | **6.4 MB** (6,409,392 bytes, float32 weights) |
| Parameters | 1,600,863 (about 1.6 M) |
| Architecture | CNN (6 conv layers) + 2-layer bidirectional GRU + CTC output |
| Input | `[1, 3, 64, 200]` RGB, values in `[-1, 1]` |
| Output | `[1, 50, 63]` logits: 50 time steps, 63 classes (blank + `a-z` `A-Z` `0-9`) |
| Reads | 6-character, case-sensitive alphanumeric AMS captchas |
| Runs on | CPU, in the browser via ONNX Runtime Web (WASM), or any ONNX runtime |

For comparison, the full extension zip is 16.2 MB because it also carries the ONNX Runtime WASM engine (11 MB) and the PaddleOCR fallback model (7.8 MB). The captcha model itself is the 6.4 MB file above.

## 1. The problem

The AMS captcha is hard for general-purpose OCR. The letters are bold, rotated, differently colored and often touching, and thick dark wavy lines are drawn across them in colors as dark as the text. General engines are trained on natural text and handle this badly: off-the-shelf PaddleOCR (PP-OCRv5) read only 1 of the 4 screenshots I could label with certainty, even after I hand-built image-cleaning steps for it.

There is no labelled dataset for this captcha and I did not want to hand-label thousands of images, so I generated the training data.

## 2. Training data: a captcha generator

[`train/gen.py`](../train/gen.py) draws a new captcha every time it is called and returns the image together with its true text. It imitates what the real captcha looks like:

- **Text**: 6 random characters from `a-z A-Z 0-9`, case-sensitive.
- **Fonts**: DejaVu Sans Bold plus Verdana, Arial, Tahoma, Trebuchet and Segoe UI Bold (six in total), size 40-54 pt on an 80 px-high canvas.
- **Glyphs**: each letter is rotated by up to ±32°, slightly stretched, and given its own muted dark color (maroon, navy, olive, dark green, slate, purple, ...). Letter spacing is tight and uneven so neighbours overlap, and the text covers only the left ~60% of the image, as in the real captcha.
- **Background**: one of several pale tints.
- **Clutter under the text**: 8-16 pastel Bezier curves, 2-6 straight pale lines and 0-3 rings.
- **Lines over the text**: 2-4 thick (2-3 px) dark wavy Bezier curves across the whole width, plus a few short dark strokes. These are the hardest part: they are as dark as the letters.
- **Speckle**: 250-600 single-pixel dots in dark and pastel colors.
- **Image quality**: half of the images are down-scaled to half size first (the live captcha looks pixelated), then everything is resized to the model input, 200x64, with a random resampling filter and sometimes a light blur.

Data is produced **online**: every training step uses brand-new images (10 CPU worker processes, about 7.5 ms per image per core). There is no fixed training set, so the network cannot memorize it and "epochs" do not exist. Samples seen: about 1.7 million.

A fixed 500-image synthetic set (random seed 123) is used as a held-out check during training.

## 3. The network

[`train/train.py`](../train/train.py), class `Net`:

```
input 3x64x200
conv3x3(3->32)  + BN + ReLU, max-pool 2x2       -> 32x32x100
conv3x3(32->64) + BN + ReLU, max-pool 2x2       -> 64x16x50
conv3x3(64->128) + BN + ReLU
conv3x3(128->128)+ BN + ReLU, max-pool 2x1      -> 128x8x50
conv3x3(128->192)+ BN + ReLU
conv3x3(192->192)+ BN + ReLU, max-pool 2x1      -> 192x4x50
reshape to 50 time steps x 768 features
linear 768->256 + ReLU
2-layer bidirectional GRU, 128 hidden units each way
linear 256->63   (blank + 62 characters)
```

The width of the image becomes the time axis (50 steps for 6 characters). The model is trained with **CTC loss**, which learns to align the 50 time steps with the 6 target letters by itself, so no letter boxes or segmentation are needed. Decoding is greedy: take the best class per step, merge repeats, drop blanks.

## 4. Training run

| Setting | Value |
|---|---|
| Optimizer | AdamW, weight decay 1e-4 |
| Learning rate | one-cycle schedule, peak 2e-3 (10% warm-up, then decay) |
| Batch size | 128 |
| Loss | CTC (blank = 0) |
| Gradient clipping | 5.0 |
| Hardware | one RTX 4050 Laptop GPU, 12 CPU threads |
| Framework | PyTorch 2.11 (CUDA 12.8), exported with `torch.onnx.export`, opset 17 |

### What actually happened (including the mistake)

1. **Run 1 (stopped at ~3,000 steps, ~18 min).** The generator spread the six letters evenly across the whole image. It reached about 80% exact-match on its own synthetic images, but on real screenshots it scored **0 of 22**. It read the first few letters correctly, then invented the rest.
2. **Diagnosis.** I compared the outputs with real captchas. The real text only fills the left ~60% of the image, with tighter spacing and more overlap, so the letters were narrower than anything the model had seen. The model had learned the generator, not the captcha.
3. **Fix.** I changed the generator's letter spacing, start position and font size to match the real layout.
4. **Run 2 (10,000 steps, 60 min).** Training restarted from the run-1 weights (everything before this was random init, no pretrained model was used) with the corrected generator.

Progress of run 2, measured every few thousand steps (real = exact matches out of the 22 labelled screenshots):

| Step | Synthetic exact-match | Real (of 22) |
|---:|---:|---:|
| 500 | 67% | 7 |
| 2,000 | 65% | 6 |
| 4,000 | 73% | 7 |
| 6,000 | 81% | 8 |
| 8,000 | 85% | 11 |
| 10,000 | 84% | 11 |

The final model is the step-10,000 checkpoint, exported to ONNX. The exported file was checked against the PyTorch checkpoint: identical predictions on all 24 test images.

## 5. Results and how far to trust them

| Test | Result |
|---|---|
| 500 held-out synthetic captchas | 84% exact-match (all 6 characters right) |
| 22 real AMS captcha screenshots | 11 / 22 (50%) exact-match |

Caveats, stated plainly:

- 18 of the 22 real labels are my own reading of the screenshots; some captchas are ambiguous (`I`/`l`/`j`/`i`), so a few "errors" may be wrong labels.
- I looked at those same screenshots while tuning the generator, so the real score is optimistic for brand-new captchas.
- The extension retries with a fresh captcha on failure, so a single-try rate around 50% still gives a good chance within three tries. Informally, on the live site it has been reliable for the author, but that is not a measured benchmark.
- Typical errors are single-letter lookalikes (`j`→`i`/`I`, `n`→`h`, `Y`→`y`) and, in tightly overlapping text, a dropped or doubled letter.

## 6. Why it is original

The weights come from training in this repository, on data from this repository's own generator, starting from random initialization. They are not a copy or fine-tune of another OCR model. The CNN+GRU+CTC design is a standard recipe (CRNN); the contribution is the generator that reproduces this specific captcha family and the model it yields.

## 7. Reproduce or improve it

```bash
pip install -r train/requirements.txt
python train/gen.py                  # sheet.png: preview of generated captchas
python train/train.py 10000          # trains from scratch, writes captcha.onnx
python train/train.py 10000 ckpt.pt  # continue from a saved checkpoint
```

Optionally put real screenshots in `train/real/` (or set `REAL_DIR`) to print a real-image score during training. If the model misreads a pattern on the live site, the best fix is to adjust `gen.py` so the generated captchas show that pattern (for example, tighter overlap or a different line thickness), then retrain.
