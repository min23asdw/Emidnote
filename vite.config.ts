import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { fileURLToPath, URL } from 'node:url';
import { deferStylesheets } from './scripts/vite/deferStylesheets';

/**
 * Spec §9.1 zero egress, with one exception: the Experimental network page may reach Twelve Data for weekly prices,
 * and only after the user enters a key and agrees (DECISIONS "Experimental network use"). Injected only into the production build: the dev server needs inline scripts and a
 * websocket for HMR. frame-ancestors cannot be set from <meta>, so it lives in public/_headers instead.
 */
export const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self' https://api.twelvedata.com https://api.massive.com",
  "form-action 'none'",
  "base-uri 'none'",
  "object-src 'none'",
].join('; ');

function cspMeta(): Plugin {
  return {
    name: 'emidnote-csp',
    apply: 'build',
    transformIndexHtml: () => [
      { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' },
    ],
  };
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    cspMeta(),
    deferStylesheets(),
    VitePWA({
      strategies: 'generateSW',
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['icons/*.png', 'icons/*.svg'],
      manifest: {
        name: 'EmidNote',
        short_name: 'EmidNote',
        description: 'จดบันทึกการลงทุนจากเอกสาร Dime! ในเครื่องของคุณเท่านั้น · ไม่มีส่วนเกี่ยวข้องกับ บล. เคเคพี ไดม์',
        lang: 'th',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        background_color: '#0b1210',
        theme_color: '#059669',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Precache everything, workers and fonts included, so the app runs offline (spec §2 PWA row).
        globPatterns: ['**/*.{js,mjs,css,html,png,svg,webp,woff2,woff,json}'],
        // One-off: lets a new worker take over at once and reload pages stuck on an old release (public/sw-rescue.js).
        importScripts: ['/sw-rescue.js'],
        globIgnores: ['sw-rescue.js'],
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        // Cloudflare Pages answers /index.html with a 308 to /, and Workbox refuses a redirected response, which
        // failed the whole install. Precache the page as / instead, which every host serves directly.
        manifestTransforms: [
          (entries) => ({
            manifest: entries.map((e) => (e.url === 'index.html' ? { ...e, url: '/' } : e)),
            warnings: [],
          }),
        ],
        // The tour's demo notes are fetched once and kept: not precached, so a visitor who never starts the tour
        // does not download them.
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.origin === self.location.origin && url.pathname.endsWith('.pdf'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'demo-notes',
              expiration: { maxEntries: 100 },
              cacheableResponse: { statuses: [200] },
            },
          },
        ],
        navigateFallback: '/',
      },
    }),
  ],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  worker: { format: 'es' },
  // Dev only. The pdf.js worker is imported only inside parse.worker.ts, so the start-up dependency scan misses it. Vite
  // then bundles it late and changes the deps hash, and a page already open gets 504 "Outdated Optimize Dep" for it.
  // The parse worker fails to load, every PDF (the demo too) is marked CORRUPT, and the sample data never appears.
  optimizeDeps: {
    include: [
      'pdfjs-dist',
      'pdfjs-dist/build/pdf.worker.mjs',
      'pdfjs-dist/legacy/build/pdf.mjs',
      'pdfjs-dist/legacy/build/pdf.worker.mjs',
    ],
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    // The polyfill would fetch() modules, which connect-src 'none' forbids.
    modulePreload: { polyfill: false },
    // Small font subsets would be inlined as data: URIs, which font-src 'self' blocks; keep fonts as files. The demo
    // PDFs are fetched, and fetch(data:) is blocked by connect-src, so they stay files too.
    assetsInlineLimit: (file) => (/\.(woff2?|ttf|otf|pdf)$/.test(file) ? false : undefined),
    chunkSizeWarningLimit: 2500,
  },
  server: { port: 5173 },
  preview: { port: 4173 },
});
