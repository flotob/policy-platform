import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // The pages read only the analysis result (types and plain functions); the model clients stay in the scripts.
  transpilePackages: ["@policy/llm", "@policy/pipeline"],
  serverExternalPackages: ["@anthropic-ai/claude-agent-sdk"],
};

export default nextConfig;
