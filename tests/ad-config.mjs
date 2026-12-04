import assert from 'node:assert/strict';
import test from 'node:test';
import { CONFIG } from '../src/config.js';
import { readInterstitialPolicy } from '../src/systems/ad-config.js';
import { Ads } from '../src/systems/ads.js';

const remote = { baseUrl: 'https://example.test/api/v1', gameId: 'avalanche-run' };
const values = { enabled: false, every_runs: 5, min_gap_seconds: 300, free_runs_per_day: 0 };
function response(url) {
  const key = url.slice(url.lastIndexOf('/') + 1);
  const value = values[key.split('.').pop()];
  return { game_id: remote.gameId, key, type: typeof value === 'boolean' ? 'boolean' : 'integer', value };
}

test('public lookups keep a false switch and zero free runs', async () => {
  const policy = await readInterstitialPolicy(remote, async url => {
    assert.ok(url.startsWith(remote.baseUrl + '/games/avalanche-run/config/ads.interstitial.'));
    return { ok: true, json: async () => response(url) };
  });
  assert.deepEqual(policy, { interstitialsEnabled: false, everyRuns: 5, gapSeconds: 300, freeRunsPerDay: 0 });
});

test('malformed, missing, and cross-game settings suppress the whole remote policy', async () => {
  for (const edit of [{ value: 0 }, { value: 1.5 }, { value: '3' }, { key: 'wrong' }, { game_id: 'other' }, { type: 'string' }]) {
    await assert.rejects(readInterstitialPolicy(remote, async url => ({ ok: true, json: async () =>
      url.endsWith('every_runs') ? { ...response(url), ...edit } : response(url) })));
  }
  await assert.rejects(readInterstitialPolicy(remote, async () => ({ ok: false })));
});

test('run interval, UTC free runs, gap, switch, policy freshness and ownership all gate display', async () => {
  const ads = new Ads();
  ads.on = true;
  ads.noAds = false;
  ads.policy = { interstitialsEnabled: true, everyRuns: 3, gapSeconds: 120, freeRunsPerDay: 2 };
  ads.policyUntil = Date.now() + 60000;
  let calls = 0;
  ads.p = { showInterstitial: async () => ({ shown: ++calls === 2 }) };
  ads.runEnded('2030-01-01');
  ads.runEnded('2030-01-01');
  assert.equal(ads.interstitialDue(), false);
  ads.runEnded('2030-01-01');
  assert.equal(await ads.showInterstitial(), false);
  assert.equal(ads.state.sinceAd, 3);
  assert.equal(await ads.showInterstitial(), true);
  assert.equal(ads.state.sinceAd, 0);
  for (let i = 0; i < 3; i++) ads.runEnded('2030-01-01');
  assert.equal(ads.interstitialDue(), false);
  ads.state.lastAd -= 120000;
  assert.equal(ads.interstitialDue(), true);
  ads.runEnded('2030-01-02');
  assert.equal(ads.interstitialDue(), false);
  ads.runEnded('2030-01-02');
  ads.runEnded('2030-01-02');
  ads.policy.interstitialsEnabled = false;
  assert.equal(await ads.showInterstitial(), false);
  ads.policy.interstitialsEnabled = true;
  for (const ownership of [true, null]) {
    ads.noAds = ownership;
    assert.equal(ads.interstitialDue(), false);
  }
  ads.noAds = false;
  ads.policyUntil = Date.now() - 1;
  assert.equal(await ads.showInterstitial(), false);
  assert.equal(calls, 2);
});

test('refresh applies admin edits and a failed refresh stops interstitials', async t => {
  const ads = new Ads();
  t.mock.method(globalThis, 'fetch', async url => ({ ok: true, json: async () => response(url) }));
  const before = CONFIG.remoteConfig;
  CONFIG.remoteConfig = remote;
  try {
    await ads.refreshPolicy();
    assert.equal(ads.policy.interstitialsEnabled, false);
    assert.equal(ads.policy.everyRuns, 5);
    globalThis.fetch.mock.mockImplementation(async () => { throw Error('offline'); });
    await ads.refreshPolicy();
    assert.equal(ads.policy, null);
    assert.equal(ads.interstitialDue(), false);
  } finally {
    CONFIG.remoteConfig = before;
  }
});
