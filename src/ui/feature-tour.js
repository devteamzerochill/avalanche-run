// Each stop refers to a real panel element. Hosted-only controls appear in
// the tour when they are present in the panel.
import { t } from '../systems/i18n.js';

const tours = {
  missions: [
    ['goal', '.row .grow:has(.bar)'],
    ['reward', '.row:has(.bar) .pill'],
    ['daily', '.daily-reward'],
    ['streak', '.streak'],
  ],
  shop: [
    ['categories', '.tabs'],
    ['wallet', '.shop-wallet'],
    ['item', '[data-pick]:not(.sel)'],
    ['equip', '.try-bar .btn'],
    ['shards', '[data-tab="shards"]'],
  ],
  ranks: [
    ['mountain', '#panelTitle'],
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
  layer.innerHTML = '<div class="tour-ring"></div><section class="tour-tip"><header><h3 id="tourHeading"></h3><small></small></header><p id="tourCopy"></p><footer><button class="tour-skip"></button><button class="tour-next"></button></footer></section>';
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
      if (r.top < bounds.top) body.scrollTop += (r.top - bounds.top - 4) / scale;
      else if (r.bottom > bounds.bottom) body.scrollTop += (r.bottom - bounds.bottom + 4) / scale;
    }
    const r = target.getBoundingClientRect();
    const left = (r.left - frame.left) / scale;
    const top = (r.top - frame.top) / scale;
    const width = r.width / scale, height = r.height / scale;
    Object.assign(ring.style, { left: left - 3 + 'px', top: top - 3 + 'px', width: width + 6 + 'px', height: height + 6 + 'px' });
    const x = Math.max(8, Math.min(layer.clientWidth - tip.offsetWidth - 8, left + width / 2 - tip.offsetWidth / 2));
    const below = top + height + 12;
    const above = below + tip.offsetHeight + 8 > layer.clientHeight && top > layer.clientHeight - top - height;
    const y = above ? top - tip.offsetHeight - 12 : below;
    tip.style.left = x + 'px';
    tip.style.top = Math.max(6, Math.min(layer.clientHeight - tip.offsetHeight - 6, y)) + 'px';
    tip.style.setProperty('--arrow-x', Math.max(16, Math.min(tip.offsetWidth - 18, left + width / 2 - x)) + 'px');
    tip.classList.toggle('above', above);
  }

  function refresh() {
    steps = tours[name].filter(([, selector]) => panel.querySelector(selector));
    let i = steps.findIndex(([id]) => id === key);
    if (i < 0) i = 0;
    if (!steps.length) return onDismiss();
    key = steps[i][0];
    target = panel.querySelector(steps[i][1]);
    tip.querySelector('h3').textContent = t('tour.' + key + '.title');
    tip.querySelector('p').textContent = t('tour.' + key);
    tip.querySelector('small').textContent = (i + 1) + ' / ' + steps.length;
    skip.textContent = t('tour.skip');
    next.textContent = t(i === steps.length - 1 ? 'tour.done' : 'slide.next');
    observer.disconnect();
    for (const element of [layer, tip, target]) observer.observe(element);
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
  refresh();
  next.focus({ preventScroll: true });
  return {
    refresh,
    close() {
      observer.disconnect();
      layer.remove();
      panel.classList.remove('touring');
      card.inert = false;
      body.scrollTop = scrollTop;
    },
  };
}
