(function () {
  'use strict';

  const LMS_ORIGIN = 'https://lms.nust.edu.pk';
  const AMS_LMS_LOGIN = 'https://ams.nust.edu.pk/lms-login.php';
  const CARD_SELECTOR = 'a[href], button, input[type="button"], input[type="submit"], [role="button"], [onclick]';
  const LMS_LABEL = /^(?:NUST\s+)?(?:LMS(?:\s*[-–:]?\s*\(?Learning Management System\)?)?|Learning Management System(?:\s*\(LMS\))?)$/i;
  const compact = text => (text || '').replace(/\s+/g, ' ').trim();

  function visible(el) {
    return el.getClientRects().length > 0 &&
      getComputedStyle(el).visibility === 'visible' &&
      !el.closest('[hidden], [inert], [aria-hidden="true"]');
  }

  function opensLms(el) {
    if (el.tagName === 'A') {
      try {
        const url = new URL(el.href);
        if (url.origin === LMS_ORIGIN || url.origin + url.pathname === AMS_LMS_LOGIN) return true;
      } catch {}
    }

    const labels = [
      el.getAttribute('aria-label'), el.getAttribute('title'), el.innerText, el.value,
      ...Array.from(el.querySelectorAll('h1,h2,h3,h4,h5,h6,img[alt]'),
        child => child.getAttribute('alt') || child.innerText)
    ];
    return labels.some(label => LMS_LABEL.test(compact(label)));
  }

  function findCard() {
    // Wait for the authenticated service-selection page to render.
    if (Array.from(document.querySelectorAll('input[type="password"], img[src*="captcha.php"]')).some(visible)) return null;
    const candidates = Array.from(document.querySelectorAll(CARD_SELECTOR))
      .filter(el => visible(el) && !el.matches(':disabled, [aria-disabled="true"]') &&
        opensLms(el));

    // Prefer a real link over a surrounding clickable container.
    return candidates.find(el => el.tagName === 'A') ||
      candidates.find(el => el.tagName === 'BUTTON' || el.getAttribute('role') === 'button') ||
      candidates[0] || null;
  }

  async function start() {
    if (!(await chrome.runtime.sendMessage({ type: 'ncs:lms-pending' }))) return;

    let checking = false;
    let finished = false;
    const observer = new MutationObserver(check);
    const timer = setTimeout(stop, 30000);

    function stop() {
      finished = true;
      observer.disconnect();
      clearTimeout(timer);
    }

    async function check() {
      if (checking || finished) return;
      const card = findCard();
      if (!card) return;

      checking = true;
      try {
        if (!card.isConnected || !visible(card)) return;
        const claimed = await chrome.runtime.sendMessage({ type: 'ncs:lms-claim' });
        stop();
        if (!claimed || !card.isConnected || !visible(card)) return;
        if (card.tagName === 'A' && card.target === '_blank') card.target = '_self';
        card.click();
      } catch {
        stop();
      } finally {
        checking = false;
      }
    }

    observer.observe(document.documentElement, {
      subtree: true, childList: true, attributes: true, characterData: true
    });
    check();
  }

  start().catch(() => {});
})();
