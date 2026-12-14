import assert from 'assert';
import fs from 'fs';
import path from 'path';

const root = path.join(__dirname, '../..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

// package.json packaging fields
assert.strictEqual(pkg.types, 'dist/core.d.ts', 'types field points at declarations');
assert.ok(Array.isArray(pkg.files) && pkg.files.includes('dist'), 'files includes dist');
assert.ok(pkg.engines && String(pkg.engines.node).includes('18'), 'node >= 18 engine declared');
assert.strictEqual(pkg.scripts.prepack, 'npm run build', 'prepack rebuilds dist');
assert.ok(pkg.exports && pkg.exports['./client'] && pkg.exports['./server'] && pkg.exports['./protocol'], 'exports subpaths declared');
assert.ok(pkg.typesVersions && pkg.typesVersions['*'].client && pkg.typesVersions['*'].server && pkg.typesVersions['*'].protocol, 'typesVersions maps subpaths');
assert.ok(!pkg.scripts['test:local'], 'no test:local script pointing at an untracked file');
assert.ok(pkg.dependencies['@types/ws'], '@types/ws shipped for ws declarations');
assert.ok(!pkg.devDependencies['@types/ws'], '@types/ws not only a dev dependency');
assert.strictEqual(pkg.np['2fa'], true, 'np 2fa restored');

// Emitted declarations should not require DOM lib or express/body-parser/multer types.
const dist = path.join(root, 'dist');
if (fs.existsSync(dist)) {
    const read = (relative: string) => fs.readFileSync(path.join(dist, relative), 'utf8');

    const interfaces = read('interfaces.d.ts');
    assert.ok(!/\bBlob\b/.test(interfaces), 'interfaces.d.ts has no DOM Blob');

    const fetchDts = read('local-channel/fetch.d.ts');
    assert.ok(!/RequestCredentials|typeof fetch/.test(fetchDts), 'fetch.d.ts is DOM-free');

    const parser = read('remote-channel/qrpcParser.d.ts');
    assert.ok(!/from ['"]express['"]/.test(parser), 'qrpcParser.d.ts does not import express');
    assert.ok(!/\b(bodyParser|multer)\.Options\b/.test(parser), 'qrpcParser.d.ts does not use body-parser/multer types');

    const httpServer = read('remote-channel/httpServer.d.ts');
    assert.ok(!/from ['"](express|body-parser|multer)['"]/.test(httpServer), 'httpServer.d.ts is framework-type-free');
}

console.log('all p2 packaging tests passed');
