import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [react(), tailwindcss()],
  server: {
    host: '0.0.0.0',
    proxy: {
      '/api': process.env.VITE_API_TARGET ?? 'http://127.0.0.1:3000',
      '/ws': { target: process.env.VITE_API_TARGET ?? 'http://127.0.0.1:3000', ws: true },
    },
  },
});
