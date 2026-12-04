import { defineConfig } from 'vite';
import { readdirSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const root = import.meta.dirname;
const lessons = existsSync(resolve(root, 'lessons'))
  ? Object.fromEntries(readdirSync(resolve(root, 'lessons')).filter(f => f.endsWith('.html')).map(f => [`lessons/${f.replace('.html', '')}`, resolve(root, 'lessons', f)]))
  : {};

export default defineConfig({
  base: './',
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['@mujoco/mujoco', 'onnxruntime-web'] },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 4000,
    rollupOptions: {
      input: {
        index: resolve(root, 'index.html'),
        simulator: resolve(root, 'simulator.html'),
        playground: resolve(root, 'playground.html'),
        ...lessons,
      },
    },
  },
  server: { port: 5180 },
});
