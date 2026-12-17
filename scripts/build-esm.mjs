// Build ESM bundles for the subpath entries. Relative modules are bundled so
// Node ESM does not need extension rewriting; package imports stay external.
import { build } from 'esbuild';

const targets = [
    { entry: 'src/client.ts', outfile: 'dist/esm/client.mjs', platform: 'browser' },
    { entry: 'src/server.ts', outfile: 'dist/esm/server.mjs', platform: 'node' },
    { entry: 'src/protocol.ts', outfile: 'dist/esm/protocol.mjs', platform: 'browser' },
    { entry: 'src/core.ts', outfile: 'dist/esm/core.mjs', platform: 'node' },
];

for (const target of targets) {
    await build({
        entryPoints: [target.entry],
        outfile: target.outfile,
        bundle: true,
        format: 'esm',
        platform: target.platform,
        target: 'es2020',
        packages: 'external',
        sourcemap: true,
        logLevel: 'silent',
        // Node ESM bundles need a `require` shim so lazy Node-only modules
        // (AsyncLocalStorage via async_hooks) load correctly. Browser bundles
        // deliberately omit this banner.
        banner: target.platform === 'node'
            ? {
                js: "import { createRequire as __qrpcCreateRequire } from 'node:module'; const require = __qrpcCreateRequire(import.meta.url);",
            }
            : undefined,
    });
}
