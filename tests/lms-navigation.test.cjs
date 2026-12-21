const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const load = file => fs.readFileSync(path.join(__dirname, '../extension', file), 'utf8');
const dashboard = 'https://lms.nust.edu.pk/my/';
const ams = 'https://ams.nust.edu.pk';

function event() {
  const listeners = [];
  return {
    addListener: fn => listeners.push(fn),
    emit: (...args) => listeners.map(fn => fn(...args))
  };
}

function background() {
  const state = {};
  const config = {};
  const session = {
    get: async key => ({ [key]: state[key] }),
    set: async values => Object.assign(state, values),
    remove: async key => { delete state[key]; }
  };
  const chrome = {
    storage: {
      session,
      sync: { get: async defaults => ({ ...defaults, ...config }) }
    },
    webNavigation: { onBeforeNavigate: event(), onCommitted: event(), onCompleted: event() },
    tabs: { onRemoved: event() },
    runtime: { onMessage: event() }
  };
  vm.runInNewContext(load('lms-background.js'), { chrome, URL });

  function nav(tabId = 1, url = dashboard, frameId = 0) {
    chrome.webNavigation.onBeforeNavigate.emit({ tabId, url, frameId });
  }
  function complete(tabId = 1) {
    chrome.webNavigation.onCompleted.emit({ tabId, url: dashboard, frameId: 0 });
  }
  function message(type, tabId = 1) {
    return new Promise(resolve => {
      chrome.runtime.onMessage.emit({ type }, { tab: { id: tabId }, frameId: 0, origin: ams }, resolve);
    });
  }

  return { nav, complete, message, config, state, chrome };
}

function card({ href = '', label = '', heading = '', hidden = false, tag = 'A', target = '' } = {}) {
  return {
    tagName: tag, href, innerText: label, target, isConnected: true, clicks: 0,
    getClientRects: () => hidden ? [] : [{}],
    closest: () => null,
    matches: () => false,
    querySelectorAll: () => heading ? [{ getAttribute: () => null, innerText: heading }] : [],
    getAttribute: () => null,
    click() { this.clicks++; }
  };
}

async function page(bg, cards = [], guards = []) {
  let observer;
  const doc = {
    documentElement: {},
    querySelectorAll(selector) {
      return selector.startsWith('input') ? guards : cards;
    }
  };
  const chrome = { runtime: { sendMessage: msg => bg.message(msg.type) } };
  class MutationObserver {
    constructor(callback) { this.callback = callback; }
    observe() { observer = this.callback; }
    disconnect() { observer = null; }
  }

  vm.runInNewContext(load('lms-navigation.js'), {
    document: doc, chrome, MutationObserver, URL,
    getComputedStyle: () => ({ visibility: 'visible' }),
    setTimeout: () => 1, clearTimeout: () => {}
  });
  const flush = () => new Promise(resolve => setImmediate(resolve));
  await flush();
  return { change: async () => { observer?.(); await flush(); } };
}

test('shortcut selects the LMS link in the originating tab and only once', async () => {
  const bg = background();
  bg.nav();
  const lms = card({ href: ams + '/lms-login.php', label: 'LMS Learning Management System Courses, assignments and learning material Open', target: '_blank' });
  const other = card({ href: 'https://myseecs.seecs.edu.pk/sso/login', label: 'SSP Student Support Portal' });
  const view = await page(bg, [other, lms]);
  await view.change();
  assert.equal(lms.clicks, 1);
  assert.equal(lms.target, '_self');
  assert.equal(other.clicks, 0);
  bg.nav(); // LMS redirects back to AMS after the click.
  const second = card({ href: dashboard });
  await page(bg, [second]);
  assert.equal(second.clicks, 0);
});

test('ordinary AMS visit and other tabs never trigger automatic navigation', async () => {
  const bg = background();
  bg.nav(2);
  const lms = card({ href: dashboard });
  await page(bg, [lms]);
  assert.equal(lms.clicks, 0);
  assert.equal(await bg.message('ncs:lms-pending', 2), true);
});

test('waits for a card, handles its title, and skips hidden cards and lookalikes', async () => {
  const bg = background();
  bg.nav();
  const hidden = card({ href: dashboard, hidden: true });
  const fake = card({ href: 'https://lms.nust.edu.pk.example.com/' });
  const cards = [hidden, fake];
  const view = await page(bg, cards);
  const lms = card({ tag: 'BUTTON', heading: 'LMS (Learning Management System)' });
  cards.push(lms);
  await view.change();
  assert.equal(hidden.clicks, 0);
  assert.equal(fake.clicks, 0);
  assert.equal(lms.clicks, 1);
});

test('does not click a card while verification controls are visible', async () => {
  const bg = background();
  bg.nav();
  const lms = card({ href: dashboard });
  const guards = [card({ tag: 'INPUT' })];
  const view = await page(bg, [lms], guards);
  assert.equal(lms.clicks, 0);
  guards.pop();
  await view.change();
  assert.equal(lms.clicks, 1);
});

test('disabled extension or LMS setting suppresses navigation', async () => {
  const bg = background();
  bg.nav();
  bg.config.autoOpenLms = false;
  assert.equal(await bg.message('ncs:lms-pending'), false);
  bg.config.autoOpenLms = true;
  bg.config.enabled = false;
  assert.equal(await bg.message('ncs:lms-claim'), false);
});

test('completed dashboard, closed tab, unrelated URL and embedded frame clear or ignore intent', async () => {
  const bg = background();
  bg.nav();
  bg.complete();
  assert.equal(await bg.message('ncs:lms-pending'), false);
  bg.nav(1, 'https://lms.nust.edu.pk/my/courses.php');
  bg.nav(1, dashboard, 1);
  assert.equal(await bg.message('ncs:lms-pending'), false);
  bg.nav();
  bg.chrome.tabs.onRemoved.emit(1);
  assert.equal(await bg.message('ncs:lms-pending'), false);
});

test('expired intent does not open LMS and a new shortcut can rearm it', async () => {
  const bg = background();
  bg.nav();
  assert.equal(await bg.message('ncs:lms-pending'), true);
  bg.state['lms-intent:1'].expires = 0;
  assert.equal(await bg.message('ncs:lms-claim'), false);
  bg.nav();
  assert.equal(await bg.message('ncs:lms-claim'), true);
});

test('fresh verification recovers a missing shortcut or previously consumed intent', async () => {
  const bg = background();
  function verify() {
    bg.chrome.webNavigation.onCommitted.emit({
      tabId: 1, url: ams + '/verify.php', frameId: 0
    });
  }
  const first = card({ href: ams + '/lms-login.php' });
  verify();
  await page(bg, [first]);
  assert.equal(first.clicks, 1);

  // Consecutive sign-ins in the same tab must work even if the previous
  // intent was consumed and the LMS completion callback was missed.
  const second = card({ href: ams + '/lms-login.php' });
  verify();
  await page(bg, [second]);
  assert.equal(second.clicks, 1);

  const third = card({ href: ams + '/lms-login.php' });
  verify();
  await page(bg, [third]);
  assert.equal(third.clicks, 1);
});

test('only top-level AMS verification can rearm the navigation', async () => {
  const bg = background();
  bg.chrome.webNavigation.onCommitted.emit({
    tabId: 1, url: ams + '/verify.php', frameId: 2
  });
  bg.chrome.webNavigation.onCommitted.emit({
    tabId: 1, url: ams + '/portal.php', frameId: 0
  });
  assert.equal(await bg.message('ncs:lms-pending'), false);
});
