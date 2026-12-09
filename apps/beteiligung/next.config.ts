import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Served with next start from a full workspace image (Dockerfile.beteiligung), not standalone.
  transpilePackages: ["@policy/db", "@policy/llm", "@policy/math", "@policy/pipeline"],
  // The Agent SDK spawns the Claude CLI; the PDF/DOCX readers ship their own workers — keep them out of the bundle.
  serverExternalPackages: ["@anthropic-ai/claude-agent-sdk", "unpdf", "mammoth"],
  // Statements and statutes are uploaded through server actions: 20 MB per file, 40 MB for a statement
  // with its attachments in one go (lib/absender.ts UPLOAD).
  experimental: { serverActions: { bodySizeLimit: "41mb" } },
  // Security review 2026-12-09: no version banner, no image optimizer, and the usual protective headers. The
  // CSP is deliberately narrow (no script rules yet: Next's inline scripts would need nonces); it leaves out
  // object-src so that a town's PDF still opens in the browser's viewer.
  poweredByHeader: false,
  images: { unoptimized: true },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
          { key: "Content-Security-Policy", value: "base-uri 'self'; form-action 'self'; frame-ancestors 'self'" },
        ],
      },
    ];
  },
};

export default nextConfig;
