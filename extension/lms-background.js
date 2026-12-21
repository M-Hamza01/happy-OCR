/* Track the LMS shortcut through AMS redirects in the originating tab. */
{
  const LMS_ORIGIN = 'https://lms.nust.edu.pk';
  const AMS_ORIGIN = 'https://ams.nust.edu.pk';
  const INTENT_MS = 15 * 60 * 1000;
  const lmsFilter = { url: [{ hostEquals: 'lms.nust.edu.pk', pathPrefix: '/my' }] };
  const keyFor = tabId => 'lms-intent:' + tabId;
  let updates = Promise.resolve();

  function serialize(task) {
    const result = updates.then(task);
    updates = result.catch(() => {});
    return result;
  }

  function isDashboard(details) {
    const url = new URL(details.url);
    return details.frameId === 0 && url.origin === LMS_ORIGIN &&
      /^\/my\/?$/.test(url.pathname);
  }

  chrome.webNavigation.onBeforeNavigate.addListener(details => {
    if (!isDashboard(details)) return;
    serialize(async () => {
      const key = keyFor(details.tabId);
      const existing = (await chrome.storage.session.get(key))[key];
      // A return to LMS after clicking its card can itself redirect to AMS.
      // Keep that intent consumed until LMS loads or the attempt expires.
      if (existing && existing.expires > Date.now()) return;
      await chrome.storage.session.set({
        [key]: { expires: Date.now() + INTENT_MS, clicked: false }
      });
    });
  }, lmsFilter);


  // A fresh AMS verification is also a new login flow. This covers cached
  // redirects and repeated sign-ins where the original shortcut was missed.
  chrome.webNavigation.onCommitted.addListener(details => {
    const url = new URL(details.url);
    if (details.frameId !== 0 || url.origin !== AMS_ORIGIN || url.pathname !== '/verify.php') return;
    serialize(() => chrome.storage.session.set({
      [keyFor(details.tabId)]: { expires: Date.now() + INTENT_MS, clicked: false }
    }));
  }, { url: [{ hostEquals: 'ams.nust.edu.pk', pathEquals: '/verify.php' }] });
  chrome.webNavigation.onCompleted.addListener(details => {
    if (isDashboard(details)) {
      serialize(() => chrome.storage.session.remove(keyFor(details.tabId)));
    }
  }, lmsFilter);

  chrome.tabs.onRemoved.addListener(tabId => {
    serialize(() => chrome.storage.session.remove(keyFor(tabId)));
  });

  chrome.runtime.onMessage.addListener((msg, sender, respond) => {
    if (!msg || !['ncs:lms-pending', 'ncs:lms-claim'].includes(msg.type)) return;
    if (!sender.tab || sender.frameId !== 0 || sender.origin !== AMS_ORIGIN) return;
    serialize(async () => {
      const cfg = await chrome.storage.sync.get({ enabled: true, autoOpenLms: true });
      if (!cfg.enabled || !cfg.autoOpenLms) return false;

      const key = keyFor(sender.tab.id);
      const intent = (await chrome.storage.session.get(key))[key];
      if (!intent || intent.clicked || intent.expires <= Date.now()) return false;
      if (msg.type === 'ncs:lms-claim') {
        await chrome.storage.session.set({ [key]: { ...intent, clicked: true } });
      }
      return true;
    }).then(respond, () => respond(false));
    return true;
  });
}
