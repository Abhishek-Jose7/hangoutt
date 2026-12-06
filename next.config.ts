import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    formats: ['image/avif', 'image/webp'],
    minimumCacheTTL: 604800,
  },
  async headers() {
    return [
      {
        source: '/images/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=31536000, immutable',
          },
        ],
      },
      {
        source: '/sw.js',
        headers: [
          {
            key: 'Cache-Control',
            value: 'no-cache, no-store, must-revalidate',
          },
          {
            key: 'Content-Type',
            value: 'application/javascript; charset=utf-8',
          },
        ],
      },
    ];
  },
  // Bundle the SQLite seed with any API route that might touch the planner.
  // On Vercel this file is copied into /var/task alongside the compiled JS,
  // then getDb() copies it to /tmp for read/write use.
  // Broadest glob so every route (Pages, App, API, RSC) has access to the
  // bundled seed. Next.js only traces JS imports; local.db is opened at
  // runtime by better-sqlite3, so we have to tell it explicitly.
  outputFileTracingIncludes: {
    '/*': ['./local.db'],
    '/api/*': ['./local.db'],
    '/api/*/*': ['./local.db'],
    '/groups/*': ['./local.db'],
    '/planner/*': ['./local.db'],
    '/join/*': ['./local.db'],
    '/share/*': ['./local.db'],
  },
};

export default nextConfig;
