import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  output: 'standalone',
  // Without this, a lockfile in the parent folder moves server.js to .next/standalone/web.
  outputFileTracingRoot: process.cwd(),
  turbopack: { root: process.cwd() },
  poweredByHeader: false,
  reactStrictMode: true,
};

export default nextConfig;
