import { resolve } from 'node:path';

const mockVideo = process.env.MEHMAAN_MOCK_VIDEO_BUILD === '1';
const logging = {
  incomingRequests: { ignore: [/^\/api\/(?:pal|status)(?:\?|$)/] },
};
const serverExternalPackages = ['pg'];
const redirects = async () => ['tab', 'view'].map(key => ({
  source: '/',
  has: [{ type: 'query', key }],
  destination: '/login',
  permanent: true,
}));

export default mockVideo ? {
  logging,
  serverExternalPackages,
  redirects,
  distDir: '.next-live-test',
  typescript: { tsconfigPath: 'tsconfig.live-test.json' },
  webpack(config) {
    config.resolve.alias['@daily-co/daily-js$'] = resolve('tooling/mock-daily.mjs');
    return config;
  },
} : { logging, serverExternalPackages, redirects };
