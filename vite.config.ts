// Vite builds the two pages; Vitest (same config) runs tests/unit and tests/integration.
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const root = import.meta.dirname;

export default defineConfig({
  // Relative asset URLs, so the build works under the GitHub Pages project path.
  base: './',
  plugins: [react()],
  // The same aliases as "paths" in tsconfig.json.
  resolve: { alias: { '@': resolve(root, 'src'), '@tests': resolve(root, 'tests') } },
  server: { port: 8010, strictPort: true, host: '127.0.0.1' },
  preview: { port: 8010, strictPort: true, host: '127.0.0.1' },
  build: {
    target: 'es2022',
    rollupOptions: {
      input: {
        index: resolve(root, 'index.html'),
        extract: resolve(root, 'extract.html'),
      },
      // The packages extract.html starts with, in files of their own: the browser downloads and compiles them side by
      // side (Vite preloads them in the HTML), and a new version of the app leaves them in the cache.
      output: {
        codeSplitting: {
          groups: [
            { name: 'colormeris', test: /node_modules[\\/]colormeris[\\/]/ }, // mostly its 1 MB of colormaps
            { name: 'vendor', test: /node_modules[\\/](react|react-dom|scheduler|jszip)[\\/]/ },
          ],
        },
      },
    },
  },
  test: {
    // Component tests opt into jsdom with `// @vitest-environment jsdom` on their first line.
    include: ['tests/{unit,integration,tmp}/**/*.test.{ts,tsx}'],
    environment: 'node',
    // The chart tests take about 2 s each, and several times that on a busy machine (the default is 5 s).
    testTimeout: 30_000,
  },
});
