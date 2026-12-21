# Changelog

## v1.0.2

- Automatically selects the LMS service card after AMS verification or when opening the LMS dashboard shortcut.
- Adds an Open LMS automatically setting, enabled by default.
- Tracks fresh sign-ins per browser tab to support repeated logins and prevent navigation loops.
- Adds automated tests for LMS navigation, including consecutive sign-ins.

## v1.0.1

- Removed the optional "custom OCR endpoint" setting: the extension can no longer send images to any server.
- Renamed to "happy-OCR: Local Captcha Reader for AMS" and removed the NUST name from the extension title and description.
- Added a privacy policy (PRIVACY.md).

## v1.0.0

- Chrome (MV3) extension that reads the NUST AMS verification captcha locally and fills the field, with optional auto-submit and retry.
- Custom CRNN+CTC captcha model (`captcha.onnx`, 6.4 MB) trained from scratch on synthetic captchas; tried first.
- PaddleOCR PP-OCRv5 recognizer (ONNX Runtime Web) bundled as a fallback for low-confidence reads.
- Training code: captcha generator (`train/gen.py`) and trainer (`train/train.py`).
- Release downloads: `happy-ocr-extension.zip` and `happy-ocr-model.onnx`.
