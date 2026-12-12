import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { defineConfig } from 'tsdown'

// `?raw` imports a file as its text, as Vite and vitest do; tsdown refuses `.css` ids without @tsdown/css, so this loads them.
const raw = {
  name: 'raw',
  resolveId: (source: string, importer?: string) =>
    source.endsWith('?raw') && importer ? resolve(dirname(importer), source) : undefined,
  load: (id: string) =>
    id.endsWith('?raw')
      ? { code: `export default ${JSON.stringify(readFileSync(id.slice(0, -4), 'utf8'))}`, moduleType: 'js' as const }
      : undefined,
}

const version = JSON.stringify(JSON.parse(readFileSync('package.json', 'utf8')).version)

export default defineConfig([
  {
    entry: { index: 'src/index.ts' },
    outDir: 'lib',
    format: 'esm',
    fixedExtension: false,
    platform: 'node',
    // The installed host stages its own reviewed installer. Never execute a helper downloaded with a release.
    define: {
      __ORCHESTRA_VERSION__: version,
      __ORCHESTRA_INSTALLER__: JSON.stringify(Object.fromEntries([
        'exit-install.mjs', 'update-dsh-orchestra.mjs', 'inspect-package.mjs', 'package-contract.mjs',
      ].map(file => [file, readFileSync('tools/updater/' + file, 'utf8')]))),
    },
    target: 'es2024',
    dts: true,
    clean: true,
    // 迁移 SQL 要跟着进 lib，defaultMigrationsDir 在打包后指向 lib/infra/sqlite/migrations
    copy: [{ from: 'src/infra/sqlite/migrations/*.sql', to: 'lib/infra/sqlite/migrations' }],
    deps: { neverBundle: [/^@deepseek-ai\//, 'zod', 'proper-lockfile'] },
  },
  {
    entry: { client: 'src/client/index.tsx' },
    outDir: 'lib',
    format: 'cjs',
    platform: 'browser',
    define: { __ORCHESTRA_VERSION__: version },
    dts: false,
    clean: false,
    plugins: [raw],
    deps: { neverBundle: [/^@deepseek-ai\//, 'react', 'react/jsx-runtime', 'react-dom'] },
    outputOptions: {
      entryFileNames: 'client.js',
      banner: 'window.__ModuleLoader__.load({ id: "dsh-orchestra", factory: (require) => {',
      footer: 'return module.exports; } });',
      intro: 'var module = { exports: {} }; var exports = module.exports;',
    },
  },
])
