import { defineConfig } from 'vite';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');
const isDev = process.argv.includes('--mode') ? process.argv[process.argv.indexOf('--mode') + 1] === 'development' : process.env.NODE_ENV === 'development';

export default defineConfig({
  root: PUBLIC_DIR,
  publicDir: false,
  build: {
    outDir: path.join(__dirname, 'dist-public'),
    emptyOutDir: true,
    minify: false,
    sourcemap: true,
    rollupOptions: {
      input: {
        admin: path.join(PUBLIC_DIR, 'admin.html'),
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    hmr: { port: 5173 },
    proxy: {
      '/api': { target: 'https://127.0.0.1:3000', changeOrigin: true, secure: false },
      '/WebUntis': { target: 'https://127.0.0.1:3000', changeOrigin: true, secure: false },
      '/healthz': { target: 'https://127.0.0.1:3000', changeOrigin: true, secure: false },
      '/readyz': { target: 'https://127.0.0.1:3000', changeOrigin: true, secure: false },
    },
  },
});