import { resolve } from 'node:path';

const mockVideo = process.env.MEHMAAN_MOCK_VIDEO_BUILD === '1';
export default mockVideo ? {
  distDir: '.next-live-test',
  typescript: { tsconfigPath: 'tsconfig.live-test.json' },
  webpack(config) {
    config.resolve.alias['@daily-co/daily-js$'] = resolve('tooling/mock-daily.mjs');
    return config;
  },
} : {};
