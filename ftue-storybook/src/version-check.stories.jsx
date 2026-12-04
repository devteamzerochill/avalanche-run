import React, { useEffect, useRef, useState } from 'react';
import './prototype.css';
import './version-check.css';

const minimumBuild = 42;

function VersionCheck({ initialPanel, platform, retryResult }) {
  const [screen, setScreen] = useState(initialPanel);
  const [installed, setInstalled] = useState(initialPanel === 'update' || retryResult === 'Update required' ? 41 : 42);
  const heading = useRef(null);
  const store = platform === 'iOS' ? 'App Store' : 'Google Play';

  useEffect(() => {
    if (screen !== 'checking') return;
    const timer = window.setTimeout(() => {
      if (initialPanel === 'retry' && retryResult === 'Still offline') setScreen('retry');
      else setScreen(installed < minimumBuild ? 'update' : 'game');
    }, 750);
    return () => window.clearTimeout(timer);
  }, [screen, installed, initialPanel, retryResult]);

  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, [screen]);

  if (screen === 'game') {
    return <iframe className="version-game" title="Avalanche Run first launch" src="./game/index.html?test&portrait&anim"
      onLoad={event => event.currentTarget.focus()} />;
  }

  const titles = {
    update: 'Please update first', retry: 'Can’t check for updates',
    checking: 'Checking for updates…', store: 'Avalanche Run',
  };
  return <main className="version-stage">
    <section className="version-card" aria-labelledby="version-heading">
      <img className="version-art" src="./game/assets/outrun-the-avalanche.webp" alt="" />
      <div className="version-copy">
        <div className="version-brand">{screen === 'store' ? store + ' preview' : 'Avalanche Run'}</div>
        <h1 id="version-heading" ref={heading} tabIndex={-1}>{titles[screen]}</h1>
        {screen === 'update' && <>
          <p>Update Avalanche Run on {store} to keep playing.</p>
          <button className="btn primary" onClick={() => setScreen('store')}>Update</button>
        </>}
        {screen === 'retry' && <>
          <p>Check your internet connection, then try again to start the game.</p>
          <button className="btn primary" onClick={() => setScreen('checking')}>Retry</button>
        </>}
        {screen === 'checking' && <p>Checking whether your version can play.</p>}
        {screen === 'store' && <>
          <p>Try returning to the game with or without installing the update.</p>
          <button className="btn primary" onClick={() => { setInstalled(minimumBuild); setScreen('checking'); }}>Install update and return</button>
          <button className="btn secondary" onClick={() => setScreen('checking')}>Return without updating</button>
        </>}
      </div>
    </section>
  </main>;
}

export default {
  title: 'Avalanche Run/Version check',
  render: args => <VersionCheck key={JSON.stringify(args)} {...args} />,
  args: { platform: 'Android', retryResult: 'Connection restored' },
  argTypes: {
    platform: { options: ['Android', 'iOS'], control: 'select' },
    retryResult: { name: 'Result on retry', options: ['Connection restored', 'Still offline', 'Update required'], control: 'select', if: { arg: 'initialPanel', eq: 'retry' } },
    initialPanel: { control: false, table: { disable: true } },
  },
};

export const PleaseUpdateFirst = { name: 'Please update first', args: { initialPanel: 'update' } };
export const Retry = { args: { initialPanel: 'retry' } };
