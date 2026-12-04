// Each stop refers to a real panel element. Hosted-only controls appear in
// the tour when they are present in the panel.
import { t } from '../systems/i18n.js';

const tours = {
  missions: [
    ['daily', '.daily-reward'],
    ['goal', '.mission-row:not(.done) .grow', '.mission-row .grow'],
    ['reward', '.mission-row:not(.done) .pill'],
    ['streak', '.streak'],
  ],
  shop: [
    ['categories', '.tabs'],
    ['wallet', '.shop-wallet .chip'],
    ['item', '[data-pick]:not(.sel)'],
    ['equip', '.try-bar .btn'],
    ['shards', '[data-tab="shards"]:not(.on)'],
    ['packs', '.packs [data-store]'],
    ['noAds', '.row.no-ads .grow'],
    ['restore', '#storeRestore'],
  ],
  ranks: [
    ['mountain', '[data-rtab="daily"]', '#panelTitle'],
    ['leaders', '.lb:not(.record)'],
    ['record', '.lb.record'],
    ['yourRank', '.lb.you'],
    ['race', '[data-rtab="race"]'],
  ],
};

export function hasFeatureTour(name) {
  return Object.hasOwn(tours, name);
}

export function openFeatureTour(panel, name, onDismiss) {
  const card = panel.querySelector('.card');
  const body = panel.querySelector('.card-body');
  const scrollTop = body.scrollTop;
  const layer = document.createElement('div');
  layer.className = 'feature-tour';
  layer.setAttribute('role', 'dialog');
  layer.setAttribute('aria-modal', 'true');
  layer.setAttribute('aria-labelledby', 'tourHeading');
  layer.setAttribute('aria-describedby', 'tourCopy');
  layer.innerHTML = '<div class="tour-ring"></div><section class="tour-tip"><header><h3 id="tourHeading"></h3><small></small></header><p id="tourCopy"></p><footer><button class="tour-skip"></button><button class="tour-next btn primary"></button></footer></section>';
  panel.append(layer);
  panel.classList.add('touring');
  card.inert = true;
  const tip = layer.querySelector('.tour-tip');
  const ring = layer.querySelector('.tour-ring');
  const skip = layer.querySelector('.tour-skip');
  const next = layer.querySelector('.tour-next');
  let key, target, steps;
  const observer = new ResizeObserver(position);

  function position() {
    if (!target?.isConnected) return;
    const frame = layer.getBoundingClientRect();
    const scale = frame.width / layer.offsetWidth;
    if (!scale) return;
    if (body.contains(target)) {
      const bounds = body.getBoundingClientRect();
      const r = target.getBoundingClientRect();
      if (r.height + 8 >= bounds.height || r.top < bounds.top - 1) {
        if (Math.abs(r.top - bounds.top) > 1) body.scrollTop += (r.top - bounds.top) / scale;
      } else if (r.bottom > bounds.bottom + 1) body.scrollTop += (r.bottom - bounds.bottom) / scale;
    }
    const r = target.getBoundingClientRect();
    const clip = body.contains(target) ? body.getBoundingClientRect() : frame;
    const left = (Math.max(r.left, clip.left) - frame.left) / scale;
    const top = (Math.max(r.top, clip.top) - frame.top) / scale;
    const width = (Math.min(r.right, clip.right) - frame.left) / scale - left;
    const height = (Math.min(r.bottom, clip.bottom) - frame.top) / scale - top;
    Object.assign(ring.style, { left: left - 3 + 'px', top: top - 3 + 'px', width: width + 6 + 'px', height: height + 6 + 'px' });
    const panelBounds = card.getBoundingClientRect();
    const panelLeft = (panelBounds.left - frame.left) / scale;
    const panelRight = (panelBounds.right - frame.left) / scale;
    tip.style.maxWidth = panelBounds.width / scale + 'px';
    const x = Math.max(panelLeft, Math.min(panelRight - tip.offsetWidth, left + width / 2 - tip.offsetWidth / 2));
    const below = top + height + 12;
    const above = below + tip.offsetHeight + 8 > layer.clientHeight && top > layer.clientHeight - top - height;
    const y = above ? top - tip.offsetHeight - 12 : below;
    tip.style.left = x + 'px';
    tip.style.top = Math.max(6, Math.min(layer.clientHeight - tip.offsetHeight - 6, y)) + 'px';
    tip.style.setProperty('--arrow-x', Math.max(16, Math.min(tip.offsetWidth - 18, left + width / 2 - x)) + 'px');
    tip.classList.toggle('above', above);
  }

  function refresh() {
    steps = tours[name].map(([id, selector, fallback]) => {
      const element = card.querySelector(selector) || (fallback && card.querySelector(fallback));
      return [id, element];
    }).filter(([, element]) => element && element.getClientRects().length);
    let i = steps.findIndex(([id]) => id === key);
    if (i < 0) i = 0;
    if (!steps.length) return onDismiss();
    key = steps[i][0];
    target = steps[i][1];
    const panelLabel = key === 'daily' && target.querySelector('.card-kicker');
    tip.querySelector('h3').textContent = panelLabel ? panelLabel.textContent : t('tour.' + key + '.title');
    tip.querySelector('p').textContent = t('tour.' + key);
    tip.querySelector('small').textContent = (i + 1) + ' / ' + steps.length;
    skip.textContent = t('tour.skip');
    next.textContent = t(i === steps.length - 1 ? 'tour.done' : 'slide.next');
    observer.disconnect();
    for (const element of [layer, card, body, tip, target]) observer.observe(element);
    position();
  }

  skip.onclick = onDismiss;
  next.onclick = () => {
    const following = steps[steps.findIndex(([id]) => id === key) + 1];
    if (!following) return onDismiss();
    key = following[0];
    refresh();
  };
  tip.setAttribute('aria-live', 'polite');
  layer.onkeydown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onDismiss();
    } else if (event.key === 'Tab') {
      event.preventDefault();
      (document.activeElement === next ? skip : next).focus();
    }
  };
  window.addEventListener('resize', position);
  body.addEventListener('scroll', position);
  refresh();
  next.focus({ preventScroll: true });
  return {
    refresh,
    close() {
      observer.disconnect();
      window.removeEventListener('resize', position);
      body.removeEventListener('scroll', position);
      layer.remove();
      panel.classList.remove('touring');
      card.inert = false;
      body.scrollTop = scrollTop;
    },
  };
}
