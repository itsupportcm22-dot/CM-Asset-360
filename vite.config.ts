import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

function lanScannerDevPlugin(): Plugin {
  return {
    name: 'cm-asset-lan-scanner',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith('/api/lan/')) return next();
        // @ts-expect-error -- JS helper module outside tsconfig root
        const { handleLanApi } = await import('./scripts/lan-scanner.mjs');
        const handled = await handleLanApi(req, res);
        if (!handled) next();
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), lanScannerDevPlugin()],
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          'react-vendor': ['react', 'react-dom', 'react-router-dom', '@tanstack/react-query'],
          charts: ['recharts'],
          supabase: ['@supabase/supabase-js'],
          forms: ['react-hook-form', '@hookform/resolvers', 'zod'],
        },
      },
    },
  },
});
