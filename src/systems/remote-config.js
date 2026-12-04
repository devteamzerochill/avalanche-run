// Read the website team's public game-ID/key API. Only transport outages
// may use a recent cached minimum; invalid config and missing keys block play.
export async function readConfigValue({ baseUrl, gameId }, key, type, request = fetch) {
  const path = baseUrl.replace(/\/$/, '') + '/games/' + encodeURIComponent(gameId) + '/config/' + encodeURIComponent(key);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3000);
  try {
    const res = await request(path, { signal: controller.signal, cache: 'no-store', credentials: 'omit' });
    if (!res.ok) {
      const error = new Error('Config HTTP ' + res.status);
      error.transient = res.status >= 500 || res.status === 408 || res.status === 429;
      throw error;
    }
    const entry = await res.json();
    const value = entry?.value;
    const valid = type === 'integer' ? Number.isSafeInteger(value) : typeof value === type;
    if (!valid || entry.game_id !== gameId || entry.key !== key || entry.type !== type) throw new Error('Invalid setting: ' + key);
    return value;
  } catch (error) {
    if (error instanceof TypeError || controller.signal.aborted) error.transient = true;
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export async function checkInstalledBuild(config, platform, info, storage, request = fetch) {
  if (!['android', 'ios'].includes(platform) || !/^\d+$/.test(info?.build) || !Number.isSafeInteger(Number(info.build)) || Number(info.build) < 1) {
    throw new Error('Missing native build number');
  }
  const key = platform + '.min_build';
  const slot = JSON.stringify([config.baseUrl, config.gameId, key]);
  let minimum;
  try {
    minimum = await readConfigValue(config, key, 'integer', request);
    if (minimum < 1) throw new Error('Invalid minimum build');
    try { storage?.setItem(slot, JSON.stringify({ minimum, time: Date.now() })); } catch { /* storage is optional */ }
  } catch (error) {
    if (!error.transient) {
      try { storage?.removeItem(slot); } catch { /* unavailable */ }
      throw error;
    }
    let cached;
    try { cached = JSON.parse(storage?.getItem(slot) || 'null'); } catch { /* absent or damaged */ }
    const age = Date.now() - cached?.time;
    if (!(Number.isSafeInteger(cached?.minimum) && cached.minimum > 0 && age >= 0 && age < 15 * 60000)) throw error;
    minimum = cached.minimum;
  }
  if (Number(info.build) >= minimum) return null;
  return readUpdateLink(config, platform, info.id, request);
}

export async function readUpdateLink(config, platform, appId, request = fetch) {
  const link = new URL(await readConfigValue(config, platform + '.update_url', 'string', request));
  if (link.protocol !== 'https:' || link.username || link.password || link.port) throw new Error('Invalid store link');
  if (platform === 'android') {
    if (link.hostname !== 'play.google.com' || link.pathname !== '/store/apps/details' || !appId || link.searchParams.getAll('id').length !== 1 || link.searchParams.get('id') !== appId) throw new Error('Wrong Google Play listing');
  } else {
    const listing = link.pathname.match(/^\/(?:[a-z]{2}\/)?app\/(?:[^/]+\/)?id(\d+)\/?$/);
    if (link.hostname !== 'apps.apple.com' || !listing || listing[1] !== config.iosStoreId) throw new Error('Wrong App Store listing');
  }
  return link.href;
}
