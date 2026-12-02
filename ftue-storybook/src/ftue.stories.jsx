import React from 'react';
import { Prototype } from './prototype.jsx';

export default {
  title: 'Avalanche Run',
  component: Prototype,
  render: (args) => <Prototype key={JSON.stringify(args)} {...args} />,
  parameters: { controls: { disable: true } },
};

export const FirstLaunch = { name: 'First launch', args: { start: 'launch' } };
export const GuidedRide = { name: 'Guided ride', args: { start: 'ride' } };
export const SurviveAndScore = { name: 'Survive and score', args: { start: 'scoring' } };
export const FirstResults = { name: 'First results', args: { start: 'results' } };
export const DailyMountainAndRanks = { name: 'Daily Mountain and Ranks', args: { start: 'daily' } };
export const MissionsAndShop = { name: 'Missions and Shop', args: { start: 'progress' } };
export const RaceTutorial = { name: 'Race tutorial', args: { start: 'race' } };
export const HowToPlayGuide = { name: 'How to Play', args: { start: 'guide' } };
