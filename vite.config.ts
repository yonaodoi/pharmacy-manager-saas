import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    // The central local API runs separately from Vite. Forward API requests
    // so sign-up/sign-in and pharmacy data work during development as well.
    proxy: {
      '/api': {
        target: process.env.PHARMACY_API_TARGET || `http://127.0.0.1:${process.env.PHARMACY_PORT || '4174'}`,
        changeOrigin: true,
      },
    },
  },
  optimizeDeps: {
    exclude: ['lucide-react', 'pdfjs-dist'],
  },
});
