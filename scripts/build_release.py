"""Builds the two release downloads into dist/:
  happy-ocr-extension.zip  the Chrome extension (manifest.json at the zip root)
  happy-ocr-model.onnx     the trained captcha model on its own
Usage: python scripts/build_release.py
"""
import pathlib, shutil, zipfile

root = pathlib.Path(__file__).resolve().parent.parent
ext = root / "extension"
out = root / "dist"
out.mkdir(exist_ok=True)

with zipfile.ZipFile(out / "happy-ocr-extension.zip", "w", zipfile.ZIP_DEFLATED, 9) as z:
    for f in sorted(ext.rglob("*")):
        if f.is_file():
            z.write(f, f.relative_to(ext).as_posix())

shutil.copy(ext / "vendor" / "captcha.onnx", out / "happy-ocr-model.onnx")
for f in sorted(out.iterdir()):
    print(f"{f.name}  {f.stat().st_size / 1e6:.1f} MB")
