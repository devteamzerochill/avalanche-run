export const inputs = {
  touch: 'Touch drag',
  hold: 'Touch hold',
  keyboard: 'Keyboard',
};

export const lessons = [
  {
    title: 'Carve around the pine',
    copy: {
      touch: 'Drag left or right on the slope to steer into a clear lane.',
      hold: 'Hold the left or right side of the slope to steer into a clear lane.',
      keyboard: 'Press ← or → to carve into a clear lane.',
    },
    obstacle: 'pine',
    actions: [['left', '← Carve left'], ['right', 'Carve right →'], ['straight', 'Ride straight']],
    success: 'Clear lane.',
    miss: 'You clipped the pine. Pick either open lane before you reach it.',
  },
  {
    title: 'Jump the marked log',
    copy: {
      touch: 'Tap the slope when you reach the yellow chevrons.',
      hold: 'Press Jump when you reach the yellow chevrons.',
      keyboard: 'Press Space at the yellow chevrons.',
    },
    obstacle: 'log',
    actions: [['jump', 'Jump at the markers'], ['straight', 'Ride over it']],
    success: 'Clean jump.',
    miss: 'The log slowed you down. Jump when you reach the yellow markers.',
  },
  {
    title: 'Hold a grab',
    copy: {
      touch: 'The ramp sends you airborne. Press and hold on the slope to grab your board.',
      hold: 'The ramp sends you airborne. Press and hold Jump to grab your board.',
      keyboard: 'The ramp sends you airborne. Hold ↓ or Space to grab your board.',
    },
    obstacle: 'ramp',
    actions: [['grab', 'Hold to grab']],
    success: 'Grab locked in.',
  },
  {
    title: 'Release before landing',
    copy: 'Let go just before you touch down. A perfect landing gives you a speed boost.',
    obstacle: 'ramp',
    actions: [['release', 'Release now'], ['late', 'Keep holding']],
    success: 'Perfect landing. Trick points and a speed boost!',
    miss: 'Sloppy landing. Release the grab before the board touches down.',
  },
  {
    title: 'Outrun the avalanche',
    copy: 'The avalanche meter shows how close the wall is. Steer right onto the blue arrows for a burst of speed.',
    obstacle: 'dash',
    actions: [['right', 'Ride onto the dash pad'], ['straight', 'Miss the pad']],
    success: 'Dash! You opened a gap.',
    miss: 'The wall gained on you. Follow the blue arrows to build speed.',
  },
];

export function passes(step, action) {
  return [
    ['left', 'right'], ['jump'], ['grab'], ['release'], ['right'],
  ][step].includes(action);
}
