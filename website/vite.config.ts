import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { wgslVitePlugin } from "@vgpu/wgsl/loader-vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/** p5.js downloads translations of its error messages from a CDN as soon as it loads. The page needs none. */
const quietP5 = {
  name: "p5-without-translations",
  transform(code: string, id: string) {
    if (!/p5\/dist\/fes-[^/]+\.js$/.test(id)) return;
    const start = "let translationPromise = new Promise(async (resolve) => {";
    if (!code.includes(start)) throw new Error("p5 has changed: check its translation download again");
    return { code: code.replace(start, `${start} return resolve();`), map: null };
  },
};

/** Link previews need a full address. Vercel gives the production domain at build time. */
const domain = process.env.VERCEL_PROJECT_PRODUCTION_URL;
const fullAddress = { name: "full-address", transformIndexHtml: (html: string) => html.replaceAll("%SITE%", domain ? `https://${domain}` : "") };

export default defineConfig({
  plugins: [fullAddress, quietP5, wgslVitePlugin(), react(), tailwindcss()],
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  // `npm run dev` packs p5 in advance, past the plugin above, so it gets it here too.
  optimizeDeps: { rolldownOptions: { plugins: [quietP5] } },
  build: { target: "es2022", chunkSizeWarningLimit: 1200 },
});
