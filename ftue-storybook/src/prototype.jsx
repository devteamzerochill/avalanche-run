import React, { useEffect, useRef, useState } from 'react';
import { inputs, lessons, passes } from './ride.js';
import { Slope } from './slope.jsx';
import { Race } from './race.jsx';
import { DailyRanks, HowToPlay, Progress, Scoring } from './features.jsx';
import './prototype.css';

export function Prototype({ start = 'launch' }) {
  const [screen, setScreen] = useState(start);
  const [input, setInput] = useState('touch');
  const [step, setStep] = useState(0);
  const [miss, setMiss] = useState('');
  const [success, setSuccess] = useState('');
  const [motion, setMotion] = useState('');
  const [bests, setBests] = useState({ practice: 0, solo: start === 'results' ? 580 : 0 });
  const [score, setScore] = useState(580);
  const [previousBest, setPreviousBest] = useState(0);
  const [solo, setSolo] = useState(start === 'results');
  const [ghost, setGhost] = useState(false);
  const panel = useRef(null);
  const initial = useRef(true);
  const lesson = lessons[step];

  useEffect(() => {
    if (initial.current) {
      initial.current = false;
      return;
    }
    panel.current.querySelector('h1')?.focus({ preventScroll: true });
  }, [screen, step]);

  function startPractice() {
    setStep(0);
    setMiss('');
    setSuccess('');
    setMotion('');
    setScreen('ride');
  }

  function finish(isSolo) {
    const mode = isSolo ? 'solo' : 'practice';
    const points = isSolo ? 580 : 760;
    setScore(points);
    setPreviousBest(bests[mode]);
    setBests({ ...bests, [mode]: Math.max(points, bests[mode]) });
    setSolo(isSolo);
    setScreen('results');
  }

  function act(action) {
    if (screen !== 'ride' || miss) return;
    if (!passes(step, action)) {
      if (!lesson.miss) return;
      setSuccess('');
      setMiss(lesson.miss);
      setMotion('miss');
      return;
    }
    setSuccess(lesson.success);
    setMotion(action);
    if (step === lessons.length - 1) finish(false);
    else setStep(step + 1);
  }

  useEffect(() => {
    if (screen !== 'ride' || input !== 'keyboard' || miss) return;
    function keydown(event) {
      if (event.repeat || event.altKey || event.metaKey || event.ctrlKey || ['SELECT', 'INPUT'].includes(event.target.tagName)) return;
      let action = { ArrowLeft: 'left', a: 'left', ArrowRight: 'right', d: 'right' }[event.key];
      if (event.code === 'Space' || event.key === 'ArrowUp' || event.key === 'w') action = step === 2 ? 'grab' : 'jump';
      if (step === 2 && ['ArrowDown', 's'].includes(event.key)) action = 'grab';
      if (action && !(step === 3 && action === 'jump')) {
        event.preventDefault();
        act(action);
      }
    }
    function keyup(event) {
      if (step === 3 && (event.code === 'Space' || ['ArrowUp', 'ArrowDown', 'w', 's'].includes(event.key))) {
        event.preventDefault();
        act('release');
      }
    }
    window.addEventListener('keydown', keydown);
    window.addEventListener('keyup', keyup);
    return () => {
      window.removeEventListener('keydown', keydown);
      window.removeEventListener('keyup', keyup);
    };
  }, [screen, input, step, miss, lesson, bests]);

  return (
    <div className="prototype">
      <header className="topbar">
        <div className="wordmark"><span className="peak" aria-hidden="true" /> Avalanche <em>Run</em></div>
        {(screen === 'launch' || screen === 'ride') && <label className="input-mode">
          <span>Controls</span>
          <select value={input} onChange={event => setInput(event.target.value)}>
            {Object.entries(inputs).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>}
        {screen === 'race' && <span className="mock-label">Mock Shards</span>}
      </header>

      <main className={`experience view-${screen}`}>
        <section className="panel" ref={panel} aria-label="Tutorial">
          {screen === 'launch' && <>
            <div className="eyebrow">First ride</div>
            <h1 tabIndex={-1}>Learn to ride.</h1>
            <p>Carve around pines, jump logs, and land your first grab. Then take on the avalanche.</p>
            <div className="action-stack">
              <button className="btn primary" onClick={startPractice}>Learn to Ride <span aria-hidden="true">→</span></button>
              <button className="btn secondary" onClick={() => setScreen('solo')}>Skip to Solo</button>
              <button className="btn quiet" onClick={() => setScreen('race')}>How Race works</button>
              <button className="btn quiet" onClick={() => setScreen('guide')}>How to Play</button>
            </div>
          </>}

          {screen === 'ride' && <>
            <div className="eyebrow">Practice · {step + 1} of {lessons.length}</div>
            <div className="lesson-track" aria-hidden="true">
              {lessons.map(({ title }, index) => <span key={title} className={index <= step ? 'reached' : ''} />)}
            </div>
            <h1 tabIndex={-1}>{lesson.title}</h1>
            <p>{typeof lesson.copy === 'string' ? lesson.copy : lesson.copy[input]}</p>
            <div className="feedback" role="status" aria-atomic="true">{miss ? <span className="error">{miss}</span> : success}</div>
            <div className="action-stack">
              {miss
                ? <button className="btn primary" autoFocus onClick={() => { setMiss(''); setMotion(''); }}>Retry lesson</button>
                : <div className={`ride-actions ${step === 0 ? 'two-lanes' : ''}`}>
                  {lesson.actions.map(([id, label], index) => <button type="button" key={id}
                    className={`btn ${index === 0 || step === 0 && index === 1 ? 'primary' : 'secondary'}`}
                    onClick={() => act(id)}>{label}</button>)}
                </div>}
              <button className="btn quiet" onClick={() => setScreen('solo')}>Skip practice</button>
            </div>
          </>}

          {screen === 'solo' && <>
            <div className="eyebrow">Solo · Daily Mountain</div>
            <h1 tabIndex={-1}>Outrun the avalanche.</h1>
            <p>Pick a clear line and keep your speed up. Your score counts toward your best on today’s mountain.</p>
            <div className="action-stack">
              <button className="btn primary" onClick={() => finish(true)}>Preview a Solo finish</button>
              <button className="btn secondary" onClick={startPractice}>Practice controls</button>
              <button className="btn quiet" onClick={() => setScreen('launch')}>Back to title</button>
            </div>
          </>}

          {screen === 'results' && <>
            <div className="eyebrow">{solo ? 'Solo results' : 'Practice results'}</div>
            <h1 tabIndex={-1}>{solo ? 'Wipeout' : 'Practice complete'}</h1>
            <div className="score"><strong>{score}</strong><span>points</span></div>
            <p className="small-copy">{solo
              ? score > previousBest ? 'New daily best' : 'Daily best'
              : score > previousBest ? 'New practice best' : 'Practice best'} · {Math.max(score, previousBest)} pts{previousBest ? ` · Previous best ${previousBest} pts` : ''}</p>
            <dl className="stats">
              <div><dt>Distance</dt><dd>{solo ? 260 : 360} <small>m</small></dd></div>
              <div><dt>Grabs landed</dt><dd>1</dd></div>
              <div><dt>Best combo</dt><dd>×{solo ? 1 : 2}</dd></div>
              <div><dt>Top speed</dt><dd>{solo ? 76 : 92} <small>km/h</small></dd></div>
            </dl>
            <p className="result-tip">{solo ? 'Tip · Start your carve early to leave room around pines.' : 'Perfect landing! Release your grab before touching down to get a speed boost.'}</p>
            <div className="action-stack">
              <button className="btn primary" onClick={() => setScreen('solo')}>Ride Again</button>
              {!solo && <button className="btn secondary" onClick={startPractice}>Replay Practice</button>}
              <button className="btn quiet" onClick={() => setScreen('race')}>How Race works</button>
            </div>
          </>}

          {screen === 'scoring' && <Scoring onPractice={startPractice} />}
          {screen === 'daily' && <DailyRanks ghost={ghost} onGhost={setGhost}
            onSolo={() => setScreen('solo')} onRace={() => setScreen('race')} />}
          {screen === 'progress' && <Progress />}
          {screen === 'race' && <Race onExit={() => setScreen('launch')} />}
          {screen === 'guide' && <HowToPlay onOpen={setScreen} onPractice={startPractice} />}
        </section>

        <div className="scene">
          <Slope obstacle={screen === 'ride' ? lesson.obstacle : screen === 'solo' ? 'pine' : screen === 'scoring' ? 'dash' : undefined}
            input={input} step={screen === 'ride' ? step : 0} inRace={screen === 'race'}
            ghost={screen === 'daily' && ghost}
            result={screen === 'results'} motion={screen === 'ride' ? motion : ''}
            onAction={screen === 'ride' && !miss ? act : undefined} />
          <div className="scene-label">{{
            launch: 'Daily Mountain', ride: input === 'keyboard' ? 'Practice slope' : 'Try the gesture on the slope',
            solo: 'Daily Mountain', results: solo ? 'Daily Mountain' : 'Practice slope', race: 'Race mountain',
            scoring: 'Practice slope', daily: 'Daily Mountain', progress: 'Daily Mountain', guide: 'Practice slope',
          }[screen]}</div>
        </div>
      </main>
    </div>
  );
}
