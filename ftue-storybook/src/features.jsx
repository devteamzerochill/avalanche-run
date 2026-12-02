import React, { useState } from 'react';

const scoring = [
  { label: 'Start', score: 240, trick: 0, combo: 0, gap: 18, copy: 'The avalanche is close. Watch the gap and keep your speed up.' },
  { label: 'Carve a near miss', score: 265, trick: 0, combo: 1, gap: 29, copy: 'A close pass earns 25 points and opens a gap.' },
  { label: 'Clear the log', score: 285, trick: 20, combo: 2, gap: 29, copy: 'A clean jump keeps the chain going. The ×2 combo doubles this jump’s trick points.' },
  { label: 'Land a perfect grab', score: 393, trick: 128, combo: 3, gap: 44, copy: 'Releasing just before touchdown doubles the grab’s trick points and gives you a speed boost.' },
  { label: 'Hit the dash pad', score: 393, trick: 128, combo: 3, gap: 72, copy: 'The blue arrows give you a burst of speed and more room ahead of the wall.' },
];

export function Scoring({ onPractice }) {
  const [index, setIndex] = useState(0);
  const beat = scoring[index];
  const next = scoring[index + 1];
  return <>
    <div className="eyebrow">Scoring tutorial</div>
    <h1 tabIndex={-1}>Survive and score</h1>
    <p>Chain moves close together to build your combo. Use boosts when the wall gains on you.</p>
    <dl className="stats">
      <div><dt>Run points</dt><dd>{beat.score}</dd></div>
      <div><dt>Trick points</dt><dd>{beat.trick}</dd></div>
      <div><dt>Combo</dt><dd>{beat.combo ? `×${beat.combo}` : '—'}</dd></div>
      <div><dt><label htmlFor="avalanche-gap">Avalanche gap</label></dt><dd><meter id="avalanche-gap" min="0" max="100" low="25" optimum="100" value={beat.gap} /></dd></div>
    </dl>
    <p className="result-tip" role="status">{beat.copy}</p>
    <div className="action-stack">
      {next
        ? <button className="btn primary" onClick={() => setIndex(index + 1)}>{next.label}</button>
        : <button className="btn primary" onClick={() => setIndex(0)}>Replay scoring example</button>}
      <button className="btn secondary" onClick={onPractice}>Replay Practice</button>
    </div>
  </>;
}

export function DailyRanks({ onSolo, onRace, ghost, onGhost }) {
  const [board, setBoard] = useState('Today');
  const race = board === 'Race';
  const rows = race ? [['Snowcap', '5 wins'], ['You', '2 wins'], ['Pinecone', '1 win']]
    : [['Snowcap', '1,280 pts'], ['You', '910 pts'], ['Pinecone', '760 pts']];
  return <>
    <div className="eyebrow">Rankings tutorial</div>
    <h1 tabIndex={-1}>Daily Mountain and Ranks</h1>
    <p>Everyone rides the same daily course. The mountain and Today rankings reset at midnight UTC.</p>
    <div className="feature-switch" role="group" aria-label="Leaderboard">
      {['Today', 'Race'].map(name => <button key={name} className="btn secondary" aria-pressed={board === name}
        onClick={() => { setBoard(name); if (name === 'Race') onGhost(false); }}>{name}</button>)}
    </div>
    <p className="small-copy" role="status">{race ? 'Race ranks riders by wins, then Shards won.' : 'Today ranks Solo scores on the current mountain.'}</p>
    <ol className="rank-list" aria-label={`Sample ${board} standings`}>
      {rows.map(([name, value]) => <li key={name}><span>{name}</span><b>{value}</b></li>)}
    </ol>
    {!race && <p className="result-tip" role="status">{ghost
      ? 'Ghost preview ready. It follows the line of your best run on this mountain.'
      : 'Your Daily best saves a ghost you can try to beat on your next ride.'}</p>}
    <div className="action-stack">
      {race
        ? <button className="btn primary" onClick={onRace}>How Race works</button>
        : <>
          <button className="btn primary" aria-pressed={ghost} onClick={() => onGhost(!ghost)}>{ghost ? 'Hide ghost preview' : 'Preview your best ghost'}</button>
          <button className="btn secondary" onClick={onSolo}>Try Solo</button>
        </>}
    </div>
  </>;
}

const items = [
  { name: 'Pine rider', cost: 500, currency: 'flakes' },
  { name: 'Ember board', unlock: 'Day 3 streak reward' },
  { name: 'Aurora trail', cost: 500, currency: 'Shards' },
];

export function Progress() {
  const [view, setView] = useState('Missions');
  const [completed, setCompleted] = useState(false);
  const [wallet, setWallet] = useState({ flakes: 520, Shards: 650 });
  const [equipped, setEquipped] = useState([]);
  const [status, setStatus] = useState('');

  function previewRun() {
    setCompleted(true);
    setWallet(current => ({ ...current, flakes: current.flakes + 30 }));
    setStatus('Mission complete. You earned 30 flakes and unlocked the Ember board on Day 3.');
  }

  function useItem({ name, cost, currency }) {
    if (cost) setWallet(current => ({ ...current, [currency]: current[currency] - cost }));
    setEquipped(current => [...current, name]);
    setStatus(`${name} equipped.`);
  }

  return <>
    <div className="eyebrow">Progress tutorial</div>
    <h1 tabIndex={-1}>Missions and Shop</h1>
    <div className="feature-switch" role="group" aria-label="Progress screens">
      {['Missions', 'Shop'].map(name => <button key={name} className="btn secondary" aria-pressed={view === name} onClick={() => { setView(name); setStatus(''); }}>{name}</button>)}
    </div>
    {view === 'Missions' ? <>
      <p>Complete missions for flakes. Your first ride on consecutive days advances your streak.</p>
      <dl className="stats">
        <div><dt>Ride 800 m in one run</dt><dd>{completed ? '800' : '620'} / 800 <small>m</small></dd></div>
        <div><dt>{completed ? 'Ember board unlocked' : 'Next reward · Ember board'}</dt><dd>Day {completed ? 3 : 2}</dd></div>
      </dl>
      <div className="action-stack">
        {completed
          ? <button className="btn primary" onClick={() => { setView('Shop'); setStatus(''); }}>Open Shop</button>
          : <button className="btn primary" onClick={previewRun}>Preview a completed mission</button>}
      </div>
    </> : <>
      <p>Spend flakes earned on the mountain or Shards from your Zero Chill wallet. Gear changes your look.</p>
      <dl className="stats">
        <div><dt>Mock flakes</dt><dd>{wallet.flakes}</dd></div>
        <div><dt>Mock Shards</dt><dd>{wallet.Shards}</dd></div>
      </dl>
      <ul className="shop-list">
        {items.map(item => {
          const inUse = equipped.includes(item.name);
          return <li key={item.name}>
            <span><b>{item.name}</b><small>{item.unlock || `${item.cost} ${item.currency}`}</small></span>
            <button className="btn secondary" disabled={inUse || (item.unlock ? !completed : wallet[item.currency] < item.cost)}
              aria-label={`${inUse ? 'Equipped' : item.unlock ? 'Equip' : 'Preview buying and equipping'} ${item.name}`}
              onClick={() => useItem(item)}>{inUse ? 'Equipped' : item.unlock ? 'Equip' : 'Try purchase'}</button>
          </li>;
        })}
      </ul>
    </>}
    <div className="feedback" role="status">{status}</div>
  </>;
}

const guide = [
  { title: 'Ride', copy: 'Carve around trees. Jump marked logs. Hold a grab in the air and let go just before landing.' },
  { title: 'Score', copy: 'Ride farther, earn near-miss points, and link clean moves to build a combo. Dash pads help you outrun the wall.', action: 'Try the scoring example', target: 'scoring' },
  { title: 'Progress', copy: 'Check ranks on the Daily Mountain, complete missions for flakes, and use the Shop to change your gear.', action: 'Open Missions and Shop', target: 'progress' },
  { title: 'Race', copy: 'Check in with Shards and outlast the field. The last rider alive wins the pot after fees.', action: 'How Race works', target: 'race' },
];

export function HowToPlay({ onOpen, onPractice }) {
  return <>
    <div className="eyebrow">Reference guide</div>
    <h1 tabIndex={-1}>How to Play</h1>
    <p>Pick a topic to review or replay the practice run.</p>
    <div className="guide-list">
      {guide.map(({ title, copy, action, target }) => <details key={title}>
        <summary>{title}</summary>
        <p>{copy}</p>
        {target && <button className="btn quiet" onClick={() => onOpen(target)}>{action}</button>}
        {target === 'progress' && <button className="btn quiet" onClick={() => onOpen('daily')}>Open Daily Mountain and Ranks</button>}
      </details>)}
    </div>
    <div className="action-stack">
      <button className="btn primary" onClick={onPractice}>Replay Practice</button>
    </div>
  </>;
}
