import React, { useEffect, useRef } from 'react';

export function Slope({ obstacle, input, onAction, step = 0, inRace = false, result = false, motion = '', ghost = false }) {
  const press = useRef(null);
  const holdTimer = useRef(null);
  const active = Boolean(onAction);

  useEffect(() => () => clearTimeout(holdTimer.current), []);

  function down(event) {
    if (!active || event.button !== 0 || input === 'keyboard') return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const start = { x: event.clientX, t: performance.now(), grabbed: false };
    press.current = start;
    if (step === 2) {
      holdTimer.current = setTimeout(() => {
        start.grabbed = true;
        onAction('grab');
      }, 300);
    }
  }

  function cancel() {
    clearTimeout(holdTimer.current);
    press.current = null;
  }

  function up(event) {
    const start = press.current;
    cancel();
    if (!start) return;
    const dx = event.clientX - start.x;
    const bounds = event.currentTarget.getBoundingClientRect();
    const side = event.clientX < bounds.left + bounds.width / 2 ? 'left' : 'right';
    if (start.grabbed || step === 3) onAction('release');
    else if (step === 1 && Math.abs(dx) < 24) onAction('jump');
    else if (input === 'hold' && performance.now() - start.t >= 180) onAction(side);
    else if (input === 'touch' && Math.abs(dx) >= 24) onAction(dx < 0 ? 'left' : 'right');
  }

  return (
    <div className={`slope ${active ? 'slope-active' : ''} scene-${motion}`} role="img"
      aria-label={active ? 'Practice slope. The buttons offer the same actions as gestures.' : ghost ? 'Snowboarder following their previous best run' : 'Snowy mountain and snowboarder'}
      onPointerDown={down} onPointerUp={up} onPointerCancel={cancel} onLostPointerCapture={cancel}>
      <div className="sun" />
      <div className="ridge ridge-back" />
      <div className="ridge ridge-front" />
      <div className="snowfield" />
      <div className="course" />
      <div className="treeline" aria-hidden="true">{[0, 1, 2, 3, 4, 5, 6, 7].map(i => <i key={i} className={`pine pine-${i}`} />)}</div>
      <div className={`obstacle obstacle-${obstacle || 'none'}`} aria-hidden="true">
        {obstacle === 'pine' && <i className="pine" />}
        {obstacle === 'log' && <><span className="log" /><span className="chevrons">⌃ ⌃ ⌃</span></>}
        {obstacle === 'ramp' && <span className="ramp">⌃</span>}
        {obstacle === 'dash' && <span className="dash">⬆</span>}
      </div>
      <div className={`rider ${(step === 2 || step === 3) && !result ? 'airborne' : ''}`} aria-hidden="true">
        <span className="rider-shadow" /><span className="snowboard" /><span className="rider-leg" />
        <span className="rider-body" /><span className="rider-head" /><span className="rider-scarf" />
      </div>
      {inRace && <div className="racer racer-one" aria-hidden="true" />}
      {inRace && <div className="racer racer-two" aria-hidden="true" />}
      {ghost && <div className="ghost-preview" aria-hidden="true"><span>Best-run ghost</span><i className="racer" /></div>}
      {active && <div className="slope-hud" aria-hidden="true">
        <span><b>{[0, 120, 260, 310, 520][step]}</b> pts</span>
        <div className={`avalanche ${step === 4 ? 'danger' : ''}`}><span>Avalanche</span><i /></div>
      </div>}
    </div>
  );
}
