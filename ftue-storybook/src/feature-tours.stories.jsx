import React from 'react';

export default {
  title: 'Avalanche Run/Feature tours',
  render: ({ panel }) => (
    <iframe key={panel} title={panel} src="./game/index.html?test&portrait"
      style={{ display: 'block', width: '100%', height: '100dvh', border: 0 }}
      onLoad={(event) => event.currentTarget.contentWindow.__GAME.panel(panel)} />
  ),
};

export const Missions = { args: { panel: 'missions' } };
export const Shop = { args: { panel: 'shop' } };
export const Ranks = { args: { panel: 'ranks' } };
