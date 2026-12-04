import { CONFIG } from '../config.js';
import { checkInstalledBuild } from '../systems/remote-config.js';
import { showGuideArt } from '../systems/assets.js';
import { t } from '../systems/i18n.js';

export function checkLaunchVersion(query, startGame) {
  const scenario = query.get('mockVersion');
  const live = !!(window.__APP && CONFIG.remoteConfig.baseUrl);
  if (!live && !['update', 'retry', 'offline', 'retry-update'].includes(scenario)) {
    startGame();
    return;
  }
  const nativePlatform = window.Capacitor?.getPlatform?.();
  const platform = live ? nativePlatform : query.get('mockPlatform') || nativePlatform;
  const store = platform === 'ios' ? 'App Store' : 'Google Play';
  const minimumBuild = 42;
  let installedBuild = scenario === 'update' || scenario === 'retry-update' ? 41 : 42;
  let attempts = 0;
  let checking = false;
  let finished = false;
  let resumeListener;
  const app = document.getElementById('app');
  const dialog = document.getElementById('versionGate');
  const brand = document.getElementById('versionBrand');
  const title = document.getElementById('versionTitle');
  const message = document.getElementById('versionMessage');
  const action = document.getElementById('versionAction');
  const back = document.getElementById('versionReturn');

  function panel(heading, body, button, onClick) {
    brand.textContent = 'Avalanche Run';
    title.textContent = heading;
    message.textContent = t('version.' + body, { store });
    action.hidden = !button;
    action.onclick = onClick || null;
    action.textContent = button ? t('version.' + button) : '';
    back.hidden = true;
    title.focus({ preventScroll: true });
  }

  function openMockStore() {
    panel('Avalanche Run', 'storeBody', 'install', () => {
      installedBuild = minimumBuild;
      check();
    });
    brand.textContent = t('version.storePreview', { store });
    back.textContent = t('version.return');
    back.hidden = false;
    back.onclick = check;
  }

  async function check() {
    if (checking || finished) return;
    checking = true;
    panel(t('version.checking'), 'checkingBody');
    try {
      if (live) {
        const info = await window.Capacitor.Plugins.App.getInfo();
        let storage;
        try { storage = window.localStorage; } catch { /* use live checks only */ }
        const url = await checkInstalledBuild(CONFIG.remoteConfig, platform, info, storage);
        if (url) {
          panel(t('version.required'), 'requiredBody', 'update', () => window.open(url, '_blank', 'noopener'));
          back.textContent = t('version.retry');
          back.hidden = false;
          back.onclick = check;
          return;
        }
      } else {
        attempts++;
        await new Promise(resolve => setTimeout(resolve, 750));
        if (scenario === 'offline' || (attempts === 1 && scenario !== 'update')) throw new Error('Mock outage');
        if (installedBuild < minimumBuild) {
          panel(t('version.required'), 'requiredBody', 'update', openMockStore);
          return;
        }
      }
    } catch {
      panel(t('version.unavailable'), 'unavailableBody', 'retry', check);
      return;
    } finally {
      checking = false;
    }
    finished = true;
    document.removeEventListener('visibilitychange', onReturn);
    resumeListener?.remove();
    dialog.close();
    app.inert = false;
    startGame();
  }

  function onReturn() {
    if (!document.hidden) check();
  }
  if (live) {
    document.addEventListener('visibilitychange', onReturn);
    const appPlugin = window.Capacitor?.Plugins?.App;
    if (appPlugin?.addListener) {
      Promise.resolve(appPlugin.addListener('resume', check)).then(listener => {
        if (finished) listener.remove();
        else resumeListener = listener;
      }).catch(() => {}); // Retry and visibilitychange still work without native events.
    }
  }

  // Keep native Back and Escape inside the gate until the version is supported.
  dialog.addEventListener('cancel', event => event.preventDefault());
  dialog.addEventListener('keydown', event => {
    if (event.key === 'Escape') event.preventDefault();
  });
  window.__appBack = () => true;
  showGuideArt(document.getElementById('versionArt'), 'carve');
  app.inert = true;
  dialog.showModal();
  check();
}
