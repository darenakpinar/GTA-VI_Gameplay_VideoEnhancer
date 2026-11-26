import type { NextConfig } from "next";

// Browser GPU rendering assets under public/browser-gpu. Later rules override
// earlier ones for the same header key, so the general rule comes first.
const NO_SNIFF = { key: "X-Content-Type-Options", value: "nosniff" };
const browserGpuHeaders = [
  {
    // Worker scripts, the manifest and the vendored runtime are not
    // content-addressed. Revalidate every time so a deploy never mixes
    // worker.mjs, gpu.mjs and ort-*.wasm from different releases.
    source: "/browser-gpu/:path*",
    headers: [{ key: "Cache-Control", value: "no-cache" }, NO_SNIFF],
  },
  {
    source: "/browser-gpu/:file([\\w.-]+\\.mjs)",
    headers: [{ key: "Content-Type", value: "text/javascript; charset=utf-8" }],
  },
  {
    source: "/browser-gpu/vendor/:file([\\w.-]+\\.mjs)",
    headers: [{ key: "Content-Type", value: "text/javascript; charset=utf-8" }],
  },
  {
    source: "/browser-gpu/vendor/:file([\\w.-]+\\.wasm)",
    headers: [{ key: "Content-Type", value: "application/wasm" }],
  },
  {
    // Model packages are named by the SHA-256 of their contents and checked on
    // load, so they never change. The worker gunzips them itself: they must be
    // served as opaque bytes, never with Content-Encoding: gzip.
    source: "/browser-gpu/models/:digest([a-f0-9]{64})\\.onnx\\.gz",
    headers: [
      { key: "Cache-Control", value: "public, max-age=31536000, immutable" },
      { key: "Content-Type", value: "application/octet-stream" },
    ],
  },
];

const nextConfig: NextConfig = {
  async headers() {
    return browserGpuHeaders;
  },
  async redirects() {
    // The Standard Enhancer moved to /legacy/standard-enhancer and is no longer linked; old links land in Gameplay Studio.
    return [{ source: "/studio/standard", destination: "/studio", permanent: true }];
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        // `as: "*.css"` would also rename *.module.css files to plain CSS and
        // strip CSS-module class names (styles.x === undefined). Leave CSS
        // modules to Next's built-in handling; none of them use Tailwind.
        condition: { not: { path: /\.module\.css$/ } },
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
