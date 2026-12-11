import assert from 'assert';

import { QrpcClientFactory } from '../local';
import { qRPCServer, getRpcContext } from '../remote';
import { FetchChannel } from '../local-channel/fetch';
import { extractBinary, restoreBinary } from '../utils/binaryCodec';
import { QrpcChannel, rpcRequest } from '../interfaces';

const makeRequest = (method: string, args: any[] = [], id = 'id'): rpcRequest => ({
    mjRPCClient: '0.1b',
    method,
    args,
    additionID: 'test',
    id,
});

class Dto {
    constructor(public name: string, public data: Buffer) { }
}

class CtxService {
    async fromHelper() {
        await new Promise<void>(resolve => setTimeout(resolve, 10));
        return getRpcContext()?.[0];
    }

    async fromLegacyField() {
        await new Promise<void>(resolve => setTimeout(resolve, 5));
        return (this as any).__innerRpcObjects?.[0];
    }
}

const main = async () => {
    // 1. Proxy must not behave like a thenable or expose implicit hooks.
    let sendCalls = 0;
    const fakeChannel: QrpcChannel = {
        async send(req) {
            sendCalls++;
            return { isErr: false, remoteReturned: req.method };
        },
    };
    const proxy: any = new QrpcClientFactory(fakeChannel).load();

    assert.strictEqual(proxy.then, undefined, 'proxy.then must be undefined');
    assert.strictEqual(proxy.catch, undefined, 'proxy.catch must be undefined');
    assert.strictEqual(proxy.toJSON, undefined, 'proxy.toJSON must be undefined');
    assert.strictEqual(proxy.toString, undefined, 'proxy.toString must be undefined');
    assert.strictEqual(proxy[Symbol.toStringTag], undefined, 'symbols must be undefined');

    await Promise.resolve(proxy); // must not trigger a remote call
    JSON.stringify(proxy);          // must not trigger a remote call
    assert.strictEqual(sendCalls, 0, 'implicit hooks must not call send()');

    assert.strictEqual(await proxy.realMethod(), 'realMethod', 'real methods still work');

    // 2. Binary nested inside a class instance is extracted and restored.
    const dto = new Dto('demo', Buffer.from([1, 2, 3]));
    const { payload, binaries } = extractBinary(dto);
    assert.strictEqual(payload.name, 'demo');
    assert.strictEqual(typeof payload.data, 'string', 'nested binary becomes a placeholder');
    assert.strictEqual(binaries.length, 1, 'nested binary collected');
    const restored = restoreBinary(payload, binaries);
    assert.deepStrictEqual([...restored.data], [1, 2, 3], 'nested binary restored');

    // 2b. Map / Set (with binary inside) survive encode + restore.
    const { payload: encoded, binaries: mapBinaries } = extractBinary({
        map: new Map<string, any>([['bytes', Buffer.from([4, 5])], ['text', 'hi']]),
        set: new Set<any>([Buffer.from([6])]),
    });
    const decoded = restoreBinary(encoded, mapBinaries);
    assert.ok(decoded.map instanceof Map, 'Map restored');
    assert.deepStrictEqual([...decoded.map.get('bytes')], [4, 5], 'binary inside Map');
    assert.strictEqual(decoded.map.get('text'), 'hi', 'plain value inside Map');
    assert.ok(decoded.set instanceof Set, 'Set restored');
    assert.deepStrictEqual([...[...decoded.set][0]], [6], 'binary inside Set');

    // 3. Circular structures produce a clear error instead of a stack overflow.
    const circular: any = { name: 'loop' };
    circular.self = circular;
    assert.throws(() => extractBinary(circular), /circular structure/i, 'circular structure rejected');

    // 4. FetchChannel must refuse binary payloads in json-only mode.
    const jsonChannel = new FetchChannel('http://127.0.0.1:1/rpc', {
        mode: 'json',
        fetch: (() => { throw new Error('fetch should not be called'); }) as any,
    });
    await assert.rejects(
        () => jsonChannel.send(makeRequest('withBinary', [Buffer.from([1])])),
        /cannot send binary payloads/i,
        'json mode rejects binary',
    );

    // 5. Per-call context is isolated across concurrent async calls.
    const server = new qRPCServer<CtxService>(new CtxService());
    const [helperA, helperB] = await Promise.all([
        server.parseMethod(makeRequest('fromHelper', [], 'a'), 'ctx-A'),
        server.parseMethod(makeRequest('fromHelper', [], 'b'), 'ctx-B'),
    ]);
    assert.strictEqual(helperA.remoteReturned, 'ctx-A', 'helper context A');
    assert.strictEqual(helperB.remoteReturned, 'ctx-B', 'helper context B');

    const [legacyA, legacyB] = await Promise.all([
        server.parseMethod(makeRequest('fromLegacyField', [], 'c'), 'legacy-A'),
        server.parseMethod(makeRequest('fromLegacyField', [], 'd'), 'legacy-B'),
    ]);
    assert.strictEqual(legacyA.remoteReturned, 'legacy-A', 'legacy context A');
    assert.strictEqual(legacyB.remoteReturned, 'legacy-B', 'legacy context B');

    console.log('all p0 regression tests passed');
};

main().catch(e => {
    console.error(e);
    process.exit(1);
});
