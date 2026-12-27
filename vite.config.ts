import { defineConfig, type Plugin } from 'vite';

/** Folds the JS and CSS into index.html so the build is one file that also opens by double-click. */
function singleFile(): Plugin {
  return {
    name: 'single-file',
    enforce: 'post',
    generateBundle(_, bundle) {
      const html = Object.values(bundle).find((f) => f.fileName === 'index.html');
      if (!html || html.type !== 'asset') return;
      let page = String(html.source);
      for (const [key, file] of Object.entries(bundle)) {
        if (file.type === 'chunk') {
          page = page.replace(new RegExp(`<script[^>]*src="[^"]*${file.fileName}"[^>]*></script>`), '');
          const code = file.code.replace(/<\/script/g, '<\\/script');
          page = page.replace('</body>', () => `<script type="module">${code}</script>\n</body>`);
          delete bundle[key];
        } else if (file.fileName.endsWith('.css')) {
          page = page.replace(new RegExp(`<link[^>]*href="[^"]*${file.fileName}"[^>]*>`), () => `<style>${file.source}</style>`);
          delete bundle[key];
        }
      }
      html.source = page;
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [singleFile()],
  build: { target: 'es2022', chunkSizeWarningLimit: 6000, modulePreload: false },
});
