# Privacy Policy: happy-OCR

_Last updated: 20 December 2026_

happy-OCR is a Chrome extension that reads the verification captcha on the AMS login page (`https://ams.nust.edu.pk/`) and fills it in for you.

**What it does with your data**

- It reads the captcha image shown on the AMS page and recognizes the text **entirely on your own device**, using a model bundled inside the extension.
- It does **not** collect, store, transmit, sell or share any personal data, login details, browsing history or captcha images. The extension makes no network requests of its own.
- Its page scripts run on `https://ams.nust.edu.pk/*`. It also detects navigation to the LMS dashboard shortcut to open the correct service card.

**What is stored**

Your extension settings are saved with Chrome's `storage` API. A temporary tab-specific flag records that you opened the LMS dashboard shortcut or AMS verification page and is cleared when the dashboard finishes loading or the tab closes. The flag expires after 15 minutes. Nothing is sent anywhere.

**Third parties**

None. There are no analytics, ads, trackers or remote servers. All code and models are packaged in the extension, and no remote code is loaded.

**Contact**

Open an issue at https://github.com/asfandkhan8585-cpu/happy-OCR/issues
