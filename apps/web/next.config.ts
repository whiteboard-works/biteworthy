import type { NextConfig } from 'next';

const config: NextConfig = {
  reactStrictMode: true,
  transpilePackages: [
    '@biteworthy/api-types',
    '@biteworthy/filter-engine',
    '@biteworthy/ui-tokens',
    '@biteworthy/version-history',
  ],
  experimental: {
    typedRoutes: true,
  },
  // The diet guides were removed with the taste-first swap (2026-12-15);
  // their indexed URLs land on the restaurant list.
  async redirects() {
    return [
      { source: '/durango', destination: '/restaurants', permanent: true },
      { source: '/durango/:diet', destination: '/restaurants', permanent: true },
    ];
  },
};

export default config;
