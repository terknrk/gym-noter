import type { NextConfig } from "next";

// Static export for Cloudflare Pages — the app is a pure client-side SPA
// talking directly to Supabase (no server runtime needed).
const nextConfig: NextConfig = {
  output: "export",
  images: {
    unoptimized: true,
  },
  typescript: {
    ignoreBuildErrors: true,
  },
  reactStrictMode: false,
};

export default nextConfig;
