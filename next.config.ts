import type { NextConfig } from "next";

// Static export: the game is a client-only app hosted on any static host
// (GitHub Pages, Cloudflare Pages, itch.io). NEXT_PUBLIC_BASE_PATH is set by
// the Pages workflow because the site lives under /<repo-name>.
const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

const nextConfig: NextConfig = {
  output: "export",
  basePath,
  trailingSlash: true,
  images: { unoptimized: true },
  reactStrictMode: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
