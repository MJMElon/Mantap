import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/** Every file under a folder, as paths relative to it (forward slashes). */
function filesIn(dir: string, root = dir): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? filesIn(p, root) : [relative(root, p).split('\\').join('/')];
  });
}

/** Writes /Mantap/sw.js (from sw/sw-template.js) with this build's files, so the app opens offline. */
function offlineWorker(): Plugin {
  return {
    name: 'mantap-offline-worker',
    apply: 'build',
    enforce: 'post', // after the HTML pages are written, so they are in the list
    generateBundle(_options, bundle) {
      const built = Object.keys(bundle).filter((f) => !f.endsWith('.map'));
      const extra = filesIn('public').filter((f) => f !== 'stock/sw.js' && !f.endsWith('.map'));
      const assets = [...new Set([...built, ...extra])].sort();
      // The build id covers every public file's CONTENT (not only its name): those files keep their
      // names between builds, so a change to one (opp-store.js, vendor/…) must still open a new cache
      const h = createHash('sha256').update(assets.join('\n')).update(readFileSync('sw/sw-template.js'));
      for (const f of extra) h.update(f).update(readFileSync(join('public', f)));
      const build = h.digest('hex').slice(0, 12);
      const source = readFileSync('sw/sw-template.js', 'utf8').replace("'__BUILD__'", JSON.stringify(build)).replace('__ASSETS__', JSON.stringify(assets));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

// Published at https://mantap.opispro.com/ (custom domain; mjmelon.github.io/Mantap/ redirects there)
export default defineConfig({
  // Relative paths: the same build works at https://mantap.opispro.com/ and https://mjmelon.github.io/Mantap/
  base: './',
  plugins: [react(), offlineWorker()],
  build: {
    sourcemap: false,
    // Two pages: the Mantap app, and Machinery (Worker CMMS phone screens) at /Mantap/machinery/
    rollupOptions: {
      input: {
        main: 'index.html',
        machinery: 'machinery/index.html',
      },
    },
  },
});
