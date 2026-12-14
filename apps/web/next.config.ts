import path from 'node:path';
import type { NextConfig } from 'next';

const config: NextConfig = {
  transpilePackages: ['@groundling/protocol'],
  poweredByHeader: false,
  agentRules: false,
  experimental: { agentUpgrade: false },
  turbopack: { root: path.join(__dirname, '../..') },
  outputFileTracingRoot: path.join(__dirname, '../..'),
  // The in-browser Fiber node shares memory between its workers, which needs a cross-origin isolated page.
  // `credentialless` keeps third-party CSS/fonts and the API loading without CORP headers on their side.
  async headers() {
    return [
      {
        source: '/wallet',
        headers: [
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
          { key: 'Cross-Origin-Embedder-Policy', value: 'credentialless' },
        ],
      },
    ];
  },
};

export default config;
