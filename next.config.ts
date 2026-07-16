import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The canvas game is client-side only — no server rendering needed
  // for the game board itself, but the app shell benefits from SSR.
  reactStrictMode: true,
};

export default nextConfig;
