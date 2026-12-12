import assert from 'assert';

import { qRPCServer } from '../remote';
import { FetchChannel } from '../local-channel/fetch';
import { encodeFrame, decodeFrame } from '../utils/wsFrame';
import { serializationError } from '../utils/serializationError';
import { restoreBinary } from '../utils/binaryCodec';
import { rpcRequest } from '../interfaces';

const makeRequest = (method: string, args: any[] = [], id = 'id'): rpcRequest => ({
    mjRPCClient: '0.1b',
    method,
    args,
    additionID: 'test',
    id,
});

const craftFrame = (header: any, trailing: Uint8Array = new Uint8Array(0)): Uint8Array => {
    const headerBytes = new TextEncoder().encode(JSON.stringify(header));
    const frame = new Uint8Array(4 + headerBytes.byteLength + trailing.byteLength);
    new DataView(frame.buffer).setUint32(0, headerBytes.byteLength, false);
    frame.set(headerBytes, 4);
    frame.set(trailing, 4 + headerBytes.byteLength);
    return frame;
};

const main = async () => {
    // 1. Frame validation: malformed frames are rejected instead of silently decoded.
    const valid = await encodeFrame({ hello: 'world', bytes: Buffer.from([1, 2]) });
    const decoded = decodeFrame(valid);
    assert.strictEqual(decoded.hello, 'world');
    assert.deepStrictEqual([...decoded.bytes], [1, 2]);

    assert.throws(() => decodeFrame(new Uint8Array([0, 0])), /missing header length/i, 'short frame');
    assert.throws(() => decodeFrame(new Uint8Array(4)), /bad header length/i, 'zero header length');
    assert.throws(() => decodeFrame(craftFrame({ v: 99, payload: {}, binaries: [] })), /Unsupported frame version/i, 'bad version');
    assert.throws(
        () => decodeFrame(craftFrame({ v: 1, payload: {}, binaries: [{ id: 'x', length: 5 }] })),
        /truncated binary payload/i,
        'truncated binary',
    );
    assert.throws(
        () => decodeFrame(craftFrame({ v: 1, payload: {}, binaries: [] }, new Uint8Array([9]))),
        /unexpected trailing bytes/i,
        'trailing bytes',
    );

    // 2. serializationError always returns a string and can drop the stack.
    assert.strictEqual(typeof serializationError(undefined), 'string', 'undefined serializes');
    assert.strictEqual(typeof serializationError(0), 'string', 'falsy number serializes');
    assert.strictEqual(serializationError(false), 'false', 'false serializes');
    assert.strictEqual(serializationError('plain'), 'plain', 'string serializes');

    const withStack = JSON.parse(serializationError(new Error('boom'), { includeStack: true }));
    assert.strictEqual(withStack.message, 'boom');
    assert.ok(withStack.stack, 'stack included when requested');

    const withoutStack = JSON.parse(serializationError(new Error('boom'), { includeStack: false }));
    assert.strictEqual(withoutStack.message, 'boom');
    assert.strictEqual(withoutStack.stack, undefined, 'stack omitted when disabled');

    // 3. qRPCServer supports plain-object services and inherited methods.
    const plainServer = new qRPCServer<any>({
        async ping() { return 'pong'; },
        notAFunction: 123,
    });
    assert.strictEqual((await plainServer.parseMethod(makeRequest('ping'))).remoteReturned, 'pong', 'plain object method');
    assert.strictEqual((await plainServer.parseMethod(makeRequest('notAFunction'))).isErr, true, 'non-functions are not methods');

    class Base {
        async inherited() { return 'base'; }
    }
    class Derived extends Base {
        async own() { return 'derived'; }
    }
    const derivedServer = new qRPCServer<Derived>(new Derived());
    assert.strictEqual((await derivedServer.parseMethod(makeRequest('inherited'))).remoteReturned, 'base', 'inherited method');
    assert.strictEqual((await derivedServer.parseMethod(makeRequest('own'))).remoteReturned, 'derived', 'own method');

    // 4. FetchChannel surfaces HTTP errors and enforces a timeout.
    const errorFetch: any = async () => ({
        ok: false,
        status: 500,
        statusText: 'Server Error',
        text: async () => 'boom',
    });
    const errorChannel = new FetchChannel('http://example.test/rpc', { fetch: errorFetch });
    await assert.rejects(() => errorChannel.send(makeRequest('m')), /HTTP 500 Server Error: boom/, 'http error surfaced');

    const hangingFetch: any = (_url: string, init: any) => new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
    });
    const slowChannel = new FetchChannel('http://example.test/rpc', { fetch: hangingFetch, timeout: 10 });
    await assert.rejects(() => slowChannel.send(makeRequest('m')), /timeout after 10ms/i, 'timeout enforced');

    // 5. __proto__ keys must not pollute prototypes on restore.
    const polluted = restoreBinary({ ['__proto__']: { hacked: true } }, []);
    assert.strictEqual(({} as any).hacked, undefined, 'global prototype untouched');
    assert.strictEqual(Object.getPrototypeOf(polluted), Object.prototype, 'clone keeps Object.prototype');
    assert.deepStrictEqual(polluted['__proto__'], { hacked: true }, 'key preserved as own property');

    console.log('all p1 regression tests passed');
};

main().catch(e => {
    console.error(e);
    process.exit(1);
});
