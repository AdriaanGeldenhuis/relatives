import { defineConfig } from 'vite';

export default defineConfig({
  base: process.env.MIRTHMORA_RELATIVES === '1' ? '/games/mirthmora/' : '/',
  server: { port: 3000, strictPort: true, watch: { ignored: ['**/android/**', '**/ios/**'] } },
  preview: { port: 4173, strictPort: true },
  build: { chunkSizeWarningLimit: 1600 },
});
