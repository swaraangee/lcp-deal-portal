import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["playwright", "playwright-core"],
  // Serverless functions never launch a browser (see ScrapeContext) — keep Playwright out of the bundles.
  outputFileTracingExcludes: {
    "*": ["node_modules/playwright/**", "node_modules/playwright-core/**", "node_modules/@playwright/**"],
  },
};

export default nextConfig;
