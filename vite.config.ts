import { copyFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

export default defineConfig(({ mode }) => {
  const outDir = mode === 'development' ? 'dev' : 'dist';
  const files = ['plugin.json', 'README.md', 'README_zh_CN.md', 'icon.png', 'preview.png'];
  return {
    plugins: [svelte(), {
      name: 'siyuan-manifest',
      buildStart() { for (const file of files) this.addWatchFile(file); },
      writeBundle() { for (const file of files) copyFileSync(file, outDir + '/' + file); },
    }],
    build: {
      outDir, emptyOutDir: false, target: 'es2022',
      lib: { entry: 'src/index.ts', formats: ['cjs'], fileName: () => 'index.js' },
      rollupOptions: { external: ['siyuan'], output: { exports: 'default', inlineDynamicImports: true, assetFileNames: 'index[extname]' } },
    },
  };
});
