import test from 'node:test';
import assert from 'node:assert/strict';
import { checkInstalledBuild } from '../src/systems/remote-config.js';

const config = { gameId: 'avalanche-run', baseUrl: 'https://staging.example/api/v1', iosStoreId: '12345678' };
const info = { id: 'com.zerochill.avalancherun', build: '41' };
const links = {
  android: 'https://play.google.com/store/apps/details?id=' + info.id,
  ios: 'https://apps.apple.com/us/app/avalanche-run/id12345678',
};
function api(minimum = 42, overrides = {}) {
  return async url => {
    const key = new URL(url).pathname.split('/').pop();
    const value = Object.hasOwn(overrides, key) ? overrides[key] : key.endsWith('.min_build') ? minimum : links[key.split('.')[0]];
    if (value instanceof Error) throw value;
    if (value === null) return new Response(null, { status: 404 });
    return Response.json({ game_id: config.gameId, key, type: key.endsWith('.min_build') ? 'integer' : 'string', value });
  };
}
const offline = async () => { throw new TypeError('offline'); };
function cache() {
  const entries = new Map();
  return { getItem: k => entries.get(k), setItem: (k,v) => entries.set(k,v), removeItem: k => entries.delete(k) };
}

test('platform minimum is compared numerically, with rollback and correct store destination', async () => {
  for (const platform of ['ios', 'android']) {
    const check = (build, min) => checkInstalledBuild(config, platform, { ...info, build }, null, api(min));
    assert.equal(await check('9', 10), links[platform]);
    assert.equal(await check('10', 10), null);
    assert.equal(await check('11', 10), null);
    assert.equal(await check('9', 9), null);
    await assert.rejects(check('unknown', 10));
  }
});

test('recent platform-specific cached minimum permits a supported build during an outage only', async t => {
  let now = 1700000000000;
  t.mock.method(Date, 'now', () => now);
  const storage = cache();
  const check = request => checkInstalledBuild(config, 'android', info, storage, request);
  await assert.rejects(check(offline));
  assert.equal(await check(api(40)), null);
  assert.equal(await check(offline), null);
  await assert.rejects(checkInstalledBuild(config, 'ios', info, storage, offline));
  await assert.rejects(checkInstalledBuild({ ...config, baseUrl: 'https://other.test' }, 'android', info, storage, offline));
  now += 15 * 60000;
  await assert.rejects(check(offline));
  assert.equal(await check(api(40)), null);
  await assert.rejects(check(api('40')));
  await assert.rejects(check(offline));
  assert.equal(await check(api(40)), null);
  await assert.rejects(check(api(null)));
  await assert.rejects(check(offline));
});

test('outdated build requires a usable listing for the actual app', async () => {
  for (const [platform, value] of [
    ['android', null], ['android', 'https://play.google.com/store/apps/details?id=other'],
    ['ios', 'https://apps.apple.com/app/id9999'], ['ios', 'https://example.test/app/id12345678'],
    ['ios', 'http://apps.apple.com/app/id12345678'],
  ]) {
    await assert.rejects(checkInstalledBuild(config, platform, info, null, api(42, { [platform + '.update_url']: value })));
  }
});

test('native launch waits for Retry, offers the store, then boots once when the minimum is lowered', async t => {
  const { CONFIG } = await import('../src/config.js');
  const { checkLaunchVersion } = await import('../src/ui/version-gate.js');
  const elements = new Map();
  const documentStub = new EventTarget();
  documentStub.getElementById = id => {
    if (!elements.has(id)) elements.set(id, Object.assign(new EventTarget(), {
      focus() {}, showModal() { this.open = true; }, close() { this.open = false; },
    }));
    return elements.get(id);
  };
  let started = 0, opened;
  const removeListener = t.mock.fn();
  const windowStub = {
    __APP: true,
    Capacitor: { getPlatform: () => 'android', Plugins: { App: {
      getInfo: async () => info,
      addListener: () => ({ remove: removeListener }),
    } } },
    open: url => { opened = url; },
  };
  const oldConfig = CONFIG.remoteConfig;
  const originalGlobals = ['window','document'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  t.after(() => {
    CONFIG.remoteConfig = oldConfig;
    for (const [key, descriptor] of originalGlobals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  CONFIG.remoteConfig = config;
  globalThis.window = windowStub;
  globalThis.document = documentStub;
  const network = t.mock.method(globalThis, 'fetch', offline);
  checkLaunchVersion(new URLSearchParams('mockVersion=retry'), () => started++);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(elements.get('versionGate').open, true);
  assert.equal(elements.get('versionAction').textContent, 'Retry');
  assert.equal(started, 0);
  network.mock.mockImplementation(api(42));
  await elements.get('versionAction').onclick();
  assert.equal(elements.get('versionAction').textContent, 'Update');
  elements.get('versionAction').onclick();
  assert.equal(opened, links.android);
  assert.equal(started, 0);
  network.mock.mockImplementation(api(41));
  documentStub.dispatchEvent(new Event('visibilitychange'));
  documentStub.dispatchEvent(new Event('visibilitychange'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(started, 1);
  assert.equal(removeListener.mock.callCount(), 1);
  assert.equal(elements.get('versionGate').open, false);
  assert.equal(elements.get('app').inert, false);
});
