import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";
import { defineConfig } from "vitest/config";

const csp = [
  "default-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self'",
  "media-src 'self' blob:",
  "connect-src 'self'",
  "worker-src 'self'",
  "font-src 'self'",
].join("; ");

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      strategies: "injectManifest",
      srcDir: "src",
      filename: "sw.ts",
      injectRegister: false,
      manifest: {
        name: "Split the G",
        short_name: "Split the G",
        description: "One-night pub wager on splitting the G. Photos are not saved.",
        start_url: "/",
        scope: "/",
        display: "standalone",
        background_color: "#120E0A",
        theme_color: "#120E0A",
        lang: "en",
        icons: [
          { src: "icons/pwa-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "icons/pwa-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
        ],
      },
      injectManifest: {
        globPatterns: ["**/*.{js,css,html,png,svg,ico,webmanifest,woff2}"],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
      },
      devOptions: { enabled: false },
      pwaAssets: { disabled: true },
    }),
    {
      name: "production-privacy-meta",
      apply: "build",
      transformIndexHtml(html) {
        const meta = [
          `<meta http-equiv="Content-Security-Policy" content="${csp}" />`,
          `<meta http-equiv="Permissions-Policy" content="camera=(self), microphone=()" />`,
        ].join("\n    ");
        return html.replace("</head>", `    ${meta}\n  </head>`);
      },
    },
  ],
  build: {
    sourcemap: false,
  },
  server: {
    proxy: {
      "/api": { target: "http://127.0.0.1:8080" },
      "/ws": { target: "ws://127.0.0.1:8080", ws: true },
    },
  },
  test: {
    environment: "happy-dom",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    restoreMocks: true,
  },
});
