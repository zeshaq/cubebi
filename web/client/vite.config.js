import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
export default defineConfig({
  root,
  plugins: [react()],
  build: {
    license: { fileName: 'third-party-licenses.txt' },
    outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 1500,
    // Keep the shared runtime out of the page bundle so ECharts keeps its cache key across UI edits.
    rolldownOptions: { output: { codeSplitting: { groups: [{ name: 'react', test: /node_modules\/react\// }] } } },
  },
  // `npm run dev` proxies API calls to the running stack.
  server: {
    port: 18453,
    proxy: { '/api': 'http://127.0.0.1:18450', '/cubejs-api': 'http://127.0.0.1:18450' },
  },
});
