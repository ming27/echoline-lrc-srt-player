import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  ...(process.env.DOCKER_BUILD === "1" ? { output: "standalone" as const } : {}),
  serverExternalPackages: ["@huggingface/transformers", "onnxruntime-node", "sharp"],
  turbopack: {
    resolveAlias: {
      sharp: { browser: "./lib/ai/emptyStub.ts" },
      "onnxruntime-node": { browser: "./lib/ai/emptyStub.ts" }
    }
  }
};

export default nextConfig;
