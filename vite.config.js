import { defineConfig } from 'vite';

/**
 * Removes oversized raw ORT WASM binaries from dist/assets because the worker
 * fetches the gzipped copy from public/wasm/ and decompresses it on demand.
 * Keeps every deployed file well under Cloudflare Pages' 25 MiB limit.
 */
function stripOversizedOrtWasm() {
  return {
    name: 'strip-oversized-ort-wasm',
    generateBundle(_, bundle) {
      for (const fileName of Object.keys(bundle)) {
        if (/^assets\/ort-wasm-.*\.wasm$/.test(fileName)) {
          delete bundle[fileName];
        }
      }
    },
  };
}

export default defineConfig({
  // Setting the base path for GitHub Pages deployment.
  base: '/matrix-rain/',
  worker: {
    format: 'es',
  },
  plugins: [stripOversizedOrtWasm()],
});
