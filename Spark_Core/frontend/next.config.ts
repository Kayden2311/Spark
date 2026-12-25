import type { NextConfig } from "next";
import { apiOrigin } from "./src/app/_lib/api-origin";

const nextConfig: NextConfig = {
  // Next.js dev only trusts localhost by default; the documented local URL is http://127.0.0.1:3000.
  allowedDevOrigins: ["127.0.0.1"],
  devIndicators: false,
  poweredByHeader: false,
  reactStrictMode: true,
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${apiOrigin()}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
