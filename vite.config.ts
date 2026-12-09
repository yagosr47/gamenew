import { defineConfig, loadEnv, type Plugin } from 'vite';
import pkg from './package.json' with { type: 'json' };

/**
 * O build final é um único script clássico (IIFE), sem `type="module"`.
 * Motivo: navegadores bloqueiam scripts ES module abertos via `file://`,
 * e o .zip da Release precisa abrir com duplo clique no index.html.
 */
function classicScriptForOffline(): Plugin {
  return {
    name: 'classic-script-for-offline',
    apply: 'build',
    enforce: 'post',
    transformIndexHtml(html) {
      return html.replace(/<script type="module" crossorigin src=/g, '<script defer src=');
    },
  };
}

export default defineConfig(({ mode }) => {
  // Inclui variáveis VITE_* do ambiente (ex.: definidas no GitHub Actions).
  const env = loadEnv(mode, '.', 'VITE_');

  return {
    // Caminhos relativos: funciona em https://<user>.github.io/<repo>/ e offline (file://).
    base: './',
    define: {
      __APP_VERSION__: JSON.stringify(env.VITE_APP_VERSION || `v${pkg.version}`),
    },
    plugins: [classicScriptForOffline()],
    build: {
      outDir: 'dist',
      target: 'es2022',
      assetsInlineLimit: 0,
      modulePreload: false,
      chunkSizeWarningLimit: 1024,
      rolldownOptions: {
        output: { format: 'iife' },
      },
    },
  };
});
