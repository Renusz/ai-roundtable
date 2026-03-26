import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Enable standalone output for Tauri sidecar bundling
  output: 'standalone',
  // Hide the floating Next.js dev indicator
  devIndicators: false,
  // Security headers for production
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          {
            key: 'X-Frame-Options',
            value: 'DENY',
          },
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
          {
            key: 'Referrer-Policy',
            value: 'strict-origin-when-cross-origin',
          },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(self), geolocation=()',
          },
          {
            key: 'Content-Security-Policy',
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-inline' 'unsafe-eval'", // Next.js requires these
              "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com", // Tailwind requires inline styles
              "img-src 'self' blob: data: https://*.googleusercontent.com https://*.gravatar.com", // Allow common avatar sources
              "font-src 'self' https://fonts.gstatic.com",
              "connect-src 'self' https://openrouter.ai http://ipc.localhost http://localhost:* tauri: https://*",
              "frame-ancestors 'none'",
            ].join('; '),
          },
        ],
      },
    ];
  },
};

export default nextConfig;
