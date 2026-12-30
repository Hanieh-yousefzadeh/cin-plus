import type { NextConfig } from 'next';

const config: NextConfig = {
  agentRules: false,
  experimental: { agentUpgrade: false, serverActions: { bodySizeLimit: '4mb' } },
};

export default config;
