import { readConfigValue } from './remote-config.js';

// Public per-game keys from the website team's remote-config contract.
const fields = [
  ['ads.interstitial.enabled', 'interstitialsEnabled', 'boolean'],
  ['ads.interstitial.every_runs', 'everyRuns', 'integer', 1],
  ['ads.interstitial.min_gap_seconds', 'gapSeconds', 'integer', 0],
  ['ads.interstitial.free_runs_per_day', 'freeRunsPerDay', 'integer', 0],
];

export async function readInterstitialPolicy({ baseUrl, gameId }, request = fetch) {
  const entries = await Promise.all(fields.map(async ([key, field, type, minimum]) => {
    const value = await readConfigValue({ baseUrl, gameId }, key, type, request);
    if (type === 'integer' && value < minimum) throw new Error('Invalid ad setting: ' + key);
    return [field, value];
  }));
  return Object.fromEntries(entries);
}
