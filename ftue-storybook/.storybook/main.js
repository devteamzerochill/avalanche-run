export default {
  stories: ['../src/*.stories.jsx'],
  staticDirs: [{ from: '../../dist/web', to: '/game' }],
  framework: '@storybook/react-vite',
  core: { disableTelemetry: true },
};
