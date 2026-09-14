import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

// `base` se puede sobreescribir al hacer build para GitHub Pages:
//   VITE_BASE=/gestor-precios-stock/ npm run build
export default defineConfig(() => ({
  base: process.env.VITE_BASE ?? '/',
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(process.cwd(), 'src'),
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: {
      output: {
        /*
         * React y el router cambian mucho menos que el código de la app, así
         * que van en su propio archivo: al publicar una versión nueva, el
         * navegador vuelve a bajar sólo lo que cambió y no los 140 kB de
         * siempre.
         */
        manualChunks: {
          vendor: ['react', 'react-dom', 'react-router-dom'],
        },
      },
    },
  },
}));
