import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  outputFileTracingExcludes: {
    "*": ["./dist/**/*", "./runtime/**/*", "./.next/cache/**/*", "./*.png", "./*.md"]
  },
  experimental: {
    serverActions: {
      bodySizeLimit: "256mb"
    }
  }
};

export default nextConfig;
