import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  env: {
    // Versão curta do commit, usada só para agrupar relatórios de erro na Central do desenvolvedor.
    NEXT_PUBLIC_APP_VERSION: (process.env.VERCEL_GIT_COMMIT_SHA ?? "local").slice(0, 7),
  },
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
