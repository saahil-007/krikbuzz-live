import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig } from 'vite';

const repoRoot = path.resolve(import.meta.dirname, '../..');
const webRoot = import.meta.dirname;

export default defineConfig(() => {
  return {
    root: webRoot,
    publicDir: path.resolve(webRoot, 'public'),
    envDir: repoRoot,
    build: {
      outDir: path.resolve(repoRoot, 'dist'),
      emptyOutDir: true,
    },
    plugins: [
      react(),
      tailwindcss(),
      // Copies apps/web/src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." still resolve in production builds.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) return;
          const distDir = path.resolve(repoRoot, 'dist');
          const srcAssets = path.resolve(webRoot, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }
        },
      },
    ],
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': repoRoot,
        '@krikbuzz/contract': path.resolve(repoRoot, 'packages/contract/src/index.ts'),
        '@krikbuzz/engine': path.resolve(repoRoot, 'packages/engine/src/index.ts'),
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
      fs: {
        allow: [repoRoot],
      },
    },
  };
});
