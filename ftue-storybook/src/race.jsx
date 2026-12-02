import React, { useEffect, useRef, useState } from 'react';

const entry = 10;
const houseFee = 10;
const riders = 4;
const pot = riders * entry;
const prize = pot * (100 - houseFee) / 100;
const startingBalance = 40;

export function Race({ onExit }) {
  const [phase, setPhase] = useState('guest');
  const [balance, setBalance] = useState(startingBalance);
  const [seconds, setSeconds] = useState(0);
  const heading = useRef(null);

  useEffect(() => {
    if (phase !== 'guest') heading.current?.focus({ preventScroll: true });
  }, [phase]);

  useEffect(() => {
    if (phase !== 'checkedIn') return;
    const timer = setTimeout(() => {
      if (seconds > 1) setSeconds(seconds - 1);
      else setPhase('live');
    }, 1000);
    return () => clearTimeout(timer);
  }, [phase, seconds]);

  function checkIn() {
    if (balance < entry) return;
    setBalance(balance - entry);
    setSeconds(8);
    setPhase('checkedIn');
  }

  function reset() {
    setBalance(startingBalance);
    setPhase('lobby');
  }

  return (
    <>
      <div className="eyebrow">Multiplayer tutorial</div>
      <h1 ref={heading} tabIndex={-1}>{{
        guest: 'How Race works', lobby: 'Check in to Race', checkedIn: 'You’re checked in',
        live: 'Last rider standing', win: 'You won the Race', out: 'Race finished', canceled: 'Race canceled',
      }[phase]}</h1>
      {phase === 'guest' && <>
        <p>Everyone rides the same mountain. Outlast every other rider to win the pot.</p>
        <ol className="race-rules">
          <li>Sign in and pay the Shards entry fee to check in.</li>
          <li>The race starts automatically when the countdown ends.</li>
          <li>The winner takes the pot after the house fee. If fewer than two riders check in, entries are refunded.</li>
        </ol>
        <div className="action-stack">
          <button className="btn primary" onClick={() => setPhase('lobby')}>Mock sign-in</button>
          <button className="btn quiet" onClick={onExit}>Back to title</button>
        </div>
      </>}
      {phase === 'lobby' && <>
        <p>Check the entry and prize before joining. The countdown starts a race wherever you are in the game.</p>
        <dl className="stats">
          <div><dt>Your balance</dt><dd>{balance} <small>Shards</small></dd></div>
          <div><dt>Entry fee</dt><dd>{entry} <small>Shards</small></dd></div>
          <div><dt>Example pot</dt><dd>{pot} <small>Shards</small></dd></div>
          <div><dt>Winner gets</dt><dd>{prize} <small>Shards</small></dd></div>
        </dl>
        <p className="small-copy">{riders} riders × {entry} Shards, with a {houseFee}% house fee.</p>
        {balance < entry && <p className="feedback error" role="status">You need {entry - balance} more Shards to check in.</p>}
        <div className="action-stack">
          <button className="btn primary" disabled={balance < entry} onClick={checkIn}>Check in · {entry} Shards</button>
          <button className="btn secondary" onClick={() => setBalance(balance < entry ? startingBalance : 4)}>
            {balance < entry ? 'Restore mock balance' : 'Preview low balance'}
          </button>
          <button className="btn quiet" onClick={onExit}>Back to title</button>
        </div>
      </>}
      {phase === 'checkedIn' && <>
        <p>Your {entry} Shards are reserved. The race starts automatically when the countdown ends.</p>
        <div className="race-clock"><span>Starts in</span><strong aria-label={`${seconds} seconds`}>00:{String(seconds).padStart(2, '0')}</strong></div>
        <div className="action-stack">
          <button className="btn secondary" onClick={() => { setBalance(balance + entry); setPhase('canceled'); }}>Preview cancellation</button>
        </div>
      </>}
      {phase === 'live' && <>
        <p>Time alive decides the race. Keep riding after the other riders wipe out or get caught.</p>
        <div className="race-clock"><span>Riders still in</span><strong>{riders}</strong></div>
        <div className="action-stack">
          <button className="btn primary" onClick={() => { setBalance(balance + prize); setPhase('win'); }}>Outlast the field</button>
          <button className="btn secondary" onClick={() => setPhase('out')}>Wipe out first</button>
        </div>
      </>}
      {['win', 'out', 'canceled'].includes(phase) && <>
        <p role="status">{{
          win: `You stayed alive the longest. ${prize} Shards were added to your mock balance.`,
          out: 'The last rider alive takes the pot after the house fee.',
          canceled: `Fewer than two riders checked in. Your ${entry} Shards were refunded.`,
        }[phase]}</p>
        <div className="race-clock"><span>Your mock balance</span><strong>{balance} <small>Shards</small></strong></div>
        <div className="action-stack">
          <button className="btn primary" onClick={reset}>Try another Race outcome</button>
          <button className="btn quiet" onClick={onExit}>Back to title</button>
        </div>
      </>}
    </>
  );
}
