import { defineConfig } from 'vite';

const backend = process.env.VITE_PROXY_TARGET || 'http://localhost:3001';
const websocketBackend = backend.replace(/^http/, 'ws');

export default defineConfig({
  server: {
    port: 5173,
    proxy: {
      '/api': backend,
      '/ws': {
        target: websocketBackend,
        ws: true
      }
    }
  },
  build: {
    outDir: 'dist'
  }
});
