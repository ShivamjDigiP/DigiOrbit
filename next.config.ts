import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";

const nextConfig: NextConfig = {
  /* config options here */
  allowedDevOrigins: ["*.trycloudflare.com"],
  cacheComponents: true,
  // The platform pages used to live under /cxo. Old bookmarks, e-mails and push links keep working.
  async redirects() {
    return [
      { source: "/cxo", destination: "/overview", permanent: false },
      { source: "/cxo/chat", destination: "/ask", permanent: false },
      { source: "/cxo/login", destination: "/login", permanent: false },
      { source: "/cxo/:path*", destination: "/:path*", permanent: false },
    ];
  },
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

// Sentry: when SENTRY_AUTH_TOKEN is set during the build, readable source maps are uploaded so error reports show
// your real file names and lines. Without it the build still works; reports just show minified code.
export default withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  silent: !process.env.CI,
  telemetry: false,
  widenClientFileUpload: true,
  sourcemaps: { disable: !process.env.SENTRY_AUTH_TOKEN },
});
