import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5199,
    // The journal server (server/index.mjs) owns /api; in production it serves the built app too.
    proxy: { '/api': 'http://localhost:5200' },
  },
});
