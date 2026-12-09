import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In production the Launchpad ingress sends /api to the backend service.
// Locally, the Vite dev server forwards /api to a backend on port 8080.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { '/api': { target: process.env.API_URL || 'http://localhost:8080', changeOrigin: true } },
  },
});
