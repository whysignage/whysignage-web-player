import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    outDir: 'dist/web',
    emptyOutDir: true,
    sourcemap: true,
    target: 'es2019',
    chunkSizeWarningLimit: 650,
    rollupOptions: {
      output: {
        chunkFileNames: 'chunks/[name]-[hash].js',
        manualChunks(id) {
          if (id.includes('@noble/post-quantum')) {
            return 'pqc-mldsa';
          }
          if (id.includes('hls.js')) {
            return 'hls-player';
          }
          return undefined;
        },
      },
    },
  },
});
