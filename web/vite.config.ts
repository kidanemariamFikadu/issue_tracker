import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    // The dev server can read project files, and the Vite and esbuild versions in
    // use have dev-server advisories. Keep it on this machine; never use --host
    // on a shared or public network.
    host: 'localhost',
    port: 5173,
    proxy: {
      // Keeps the session cookie first-party in development.
      '/api': { target: 'http://localhost:4000', changeOrigin: true },
    },
  },
});
