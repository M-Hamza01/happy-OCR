# Changelog

## v1.0.0

- Chrome (MV3) extension that reads the NUST AMS verification captcha locally and fills the field, with optional auto-submit and retry.
- Custom CRNN+CTC captcha model (`captcha.onnx`, 6.4 MB) trained from scratch on synthetic captchas; tried first.
- PaddleOCR PP-OCRv5 recognizer (ONNX Runtime Web) bundled as a fallback for low-confidence reads.
- Training code: captcha generator (`train/gen.py`) and trainer (`train/train.py`).
- Release downloads: `happy-ocr-extension.zip` and `happy-ocr-model.onnx`.
