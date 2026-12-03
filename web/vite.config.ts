import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { porosShell } from './pwa.ts';

export default defineConfig({
  plugins: [react(), tailwindcss(), porosShell()],
  server: {
    host: '127.0.0.1',
    proxy: {
      '^/api/v1(?:/|$)': {
        target: 'http://127.0.0.1:3026',
        rewrite: (path) => path.slice('/api'.length),
      },
    },
  },
});
