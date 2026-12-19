# NUST AMS Captcha Solver

Chrome MV3 extension for https://ams.nust.edu.pk/verify.php. Captures the
captcha, reads it with a bundled OCR engine, fills the answer (optionally
submits and retries). No network at runtime, no API keys.

## Install

1. Unzip nust-ams-captcha-solver.zip
2. chrome://extensions -> Developer mode
3. Load unpacked -> the unzipped folder
4. Sign in to AMS; the extension takes over on the verify step

## Self-test

Popup -> Run self-test. Renders synthetic captchas and scores the pipeline,
so accuracy can be shown without a live login.

## Design notes

verify.php sends this CSP:

    default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self';
    connect-src 'self'; frame-ancestors 'none'; object-src 'none'

- No frame-src, so default-src 'none' applies and an injected extension iframe
  is refused. OCR runs in an offscreen document, which has its own CSP.
- style-src 'self' blocks an injected style block, so the panel uses
  adoptedStyleSheets, which CSP does not gate.
- img-src 'self' blocks data: images, so the preview is a canvas.
- script-src 'self' blocks page-context scripts, so everything ships as a
  content script, injected outside page CSP.
- Their global app.css cannot bleed in: shadow root plus :host{all:initial}.

The captcha URL is /captcha.php?id=<hex> with cache-control: no-store and a
per-render id. Re-fetching can return a different code than the one shown, so
the extension draws the live img into a canvas and uses those bytes.

Reading it: a small custom CRNN+CTC model (vendor/captcha.onnx, trained on synthetic
copies of this captcha, see train/) reads the raw image first. If it is not confident
(6 chars, >=75%), the PaddleOCR pipeline below runs as a fallback.

Fallback: glyphs are dark navy, noise is bright green/pink/cyan plus dots.
Four threshold variants are produced, long runs (strike lines) are removed,
strokes are dilated (plus the raw image), then PaddleOCR PP-OCRv5 (English
recognizer, ONNX, run by onnxruntime-web WASM) reads each variant. CTC output
is masked to A-Za-z0-9. Best-confidence variant wins. Everything is bundled in
vendor/ (~20 MB); nothing is fetched at runtime.

Field selection skips the page honeypot (nx_hp_field, tabindex="-1").

Pre-warming: when a captcha appears, the engine is created and the model
parsed in the background, so Solve is instant. The background re-checks that
the offscreen document still exists before trusting its ready flag.

Retry: counter in sessionStorage; a failed submit reloads the page and the
next pass runs against the fresh captcha, capped by the retry limit.

## Controls

- Alt+S solves now
- Alt+click an image or an input pins it manually
- Panel: Solve, Fill only, New picture, Copy
- Popup: toggles, pre-warm, retry limit, confidence floor, optional endpoint

## Demo script

1. Land on the verify step: panel shows Warming... then Engine ready
2. Run self-test once to establish accuracy in one click
3. Press Solve: instant, shows preview, read and confidence
4. Submit one wrong answer to show the retry loop recovering
5. Turn Submit automatically off and use Fill only for manual override
6. DevTools Network filtered to ams.nust.edu.pk: no image uploads
7. Optional: show the CSP header and these design notes

## Tuning

- Too many wrong reads: raise Min confidence to about 65
- Layout changed: Alt+click to pin, or edit scoreImg / findInput
- Better accuracy: set a Custom OCR endpoint (POST image, charset ->
  text, confidence); local OCR stays the fallback

## Known limits

- Per-pass accuracy on a 6-character distorted captcha is roughly 50-80%; the
  retry loop is what makes the flow reliable, not single-shot accuracy
- i/l/1, O/0, c/e are the usual confusions; whitelist and confidence floor
  mitigate them
- Pre-warm loads the ~8 MB model into WASM (single thread, a few seconds of CPU); disable on low-end machines
- Heavy DOM changes degrade detection; pinning still works
- Offscreen documents need Chrome 116+
