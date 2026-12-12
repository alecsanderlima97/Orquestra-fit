import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    agentUpgrade: "security",
  },
  async headers() {
    return [
      {
        source: "/OrquestraBridgeSetup.cmd",
        headers: [
          { key: "Content-Type", value: "application/octet-stream" },
          { key: "Content-Disposition", value: "attachment; filename=OrquestraBridgeSetup.cmd" },
        ],
      },
    ];
  },
};

export default nextConfig;
