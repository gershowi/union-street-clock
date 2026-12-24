import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

const appPort = Number(process.env.PORT ?? 8787);

export default defineConfig({
  root: 'simulator',
  plugins: [vue()],
  server: {
    port: 5173,
    proxy: { '/api': `http://localhost:${appPort}` },
  },
  build: { outDir: '../dist/simulator', emptyOutDir: true },
});
