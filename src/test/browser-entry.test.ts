import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { build } from 'esbuild';

const dist = path.join(__dirname, '../../dist');
const clientEntry = path.join(dist, 'client.js');

const main = async () => {
    assert.ok(fs.existsSync(clientEntry), 'dist/client.js must exist (npm test runs the build first)');

    // Bundling the published client entry for the browser must not require any
    // Node.js built-in modules. This guards the client/server entry split.
    const result = await build({
        entryPoints: [clientEntry],
        bundle: true,
        platform: 'browser',
        format: 'esm',
        write: false,
        logLevel: 'silent',
    });

    const output = result.outputFiles[0].text;
    assert.ok(output.length > 0, 'client bundle is not empty');

    const nodeBuiltinRequire = /require\(["'](?:node:)?(?:stream|zlib|net|tls|http|https|fs|path|os|child_process)["']\)/;
    assert.ok(!nodeBuiltinRequire.test(output), 'client bundle contains no Node.js built-in requires');

    const esmEntry = path.join(dist, 'esm/client.mjs');
    if (fs.existsSync(esmEntry)) {
        const esmResult = await build({
            entryPoints: [esmEntry],
            bundle: true,
            platform: 'browser',
            format: 'esm',
            write: false,
            logLevel: 'silent',
        });
        assert.ok(esmResult.outputFiles[0].text.length > 0, 'esm client bundle is not empty');
    }

    console.log('browser entry test passed');
};

main().catch(e => {
    console.error(e);
    process.exit(1);
});
