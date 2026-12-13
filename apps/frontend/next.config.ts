import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV === "development";

// Content-Security-Policy without nonces (Next.js guide "Content Security Policy", "Without Nonces"):
// keeps static rendering. Inline scripts stay allowed because Next.js emits them; what this blocks is
// loading script from any other origin, framing by other sites (clickjacking), plugins and <base> tricks.
// connect-src allows any https origin because large uploads go straight to BACKEND_PUBLIC_URL, whose
// value is only known at runtime on some hosts.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "font-src 'self' data:",
  `connect-src 'self' https:${isDev ? " http: ws:" : ""}`,
  "media-src 'self' blob:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // The scan screen uses the camera on this site only; nothing else is needed.
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(), payment=()" },
];

const nextConfig: NextConfig = {
  // PDF.js loads native canvas bindings and its worker through Node resolution.
  serverExternalPackages: ["pdf-parse", "@napi-rs/canvas"],
  experimental: {
    // Every page needs a round trip Vercel → tunnel → backend. Keep a visited page in the
    // browser for 30 s so going back and forth (list ↔ review) is instant. Every form that
    // changes data calls router.refresh(), which empties this cache.
    staleTimes: { dynamic: 30 },
  },
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders }];
  },
};

export default nextConfig;
