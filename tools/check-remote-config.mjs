// Read-only probe for the website team's staging deployment.
import { CONFIG } from '../src/config.js';
import { readConfigValue, readUpdateLink } from '../src/systems/remote-config.js';
import { readInterstitialPolicy } from '../src/systems/ad-config.js';
import { readFile } from 'node:fs/promises';

const [baseUrl, iosStoreId] = process.argv.slice(2);
if (!baseUrl || !/^\d+$/.test(iosStoreId ?? '')) {
  console.error('Usage: node tools/check-remote-config.mjs <API base URL> <numeric App Store ID>');
  process.exitCode = 1;
} else {
  const config = { ...CONFIG.remoteConfig, baseUrl, iosStoreId };
  const { appId } = JSON.parse(await readFile(new URL('../mobile/capacitor.config.json', import.meta.url), 'utf8'));
  for (const [platform, origin] of [['android', 'https://localhost'], ['ios', 'capacitor://localhost']]) {
    const request = async (url, options) => {
      const res = await fetch(url, { ...options, headers: { Origin: origin } });
      if (![origin, '*'].includes(res.headers.get('access-control-allow-origin'))) throw new Error('Missing CORS permission for ' + origin);
      return res;
    };
    try {
      const minimum = await readConfigValue(config, platform + '.min_build', 'integer', request);
      if (minimum < 1) throw new Error('Invalid minimum build');
      const link = await readUpdateLink(config, platform, appId, request);
      const ads = await readInterstitialPolicy(config, request);
      console.log(platform, { minimum, link, ads });
    } catch (error) {
      console.error(platform, error.message);
      process.exitCode = 1;
    }
  }
}
