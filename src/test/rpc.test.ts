import assert from 'assert';
import express from 'express';

import { QrpcClientFactory } from '../local';
import { qRPCServer } from '../remote';
import { FetchChannel } from '../local-channel/fetch';
import { QrpcParser } from '../remote-channel/qrpcParser';
import { QrpcError, QrpcErrorCode } from '../errors';

class TestService {
    async echoNumber(n: number) {
        return n;
    }

    async concat(a: string, b: string) {
        return a + b;
    }

    async sum(values: number[]) {
        return values.reduce((a, b) => a + b, 0);
    }

    async echoBinary(buf: any) {
        return buf;
    }

    async echoFloat32(view: Float32Array) {
        return view;
    }

    async makeBinary() {
        return Buffer.from([1, 2, 3, 4]);
    }

    async nested(payload: any) {
        return {
            received: payload,
            extra: Buffer.from([9, 9]),
        };
    }

    async returnsUndefined() {
        return undefined;
    }

    async payloadLength(value: string) {
        return value.length;
    }

    async boom() {
        throw new Error('kaboom');
    }
}

const toBytes = async (value: any): Promise<number[]> => {
    if (value instanceof ArrayBuffer) {
        return [...new Uint8Array(value)];
    }
    if (ArrayBuffer.isView(value)) {
        return [...new Uint8Array(value as any)];
    }
    return [...new Uint8Array(await value.arrayBuffer())];
};

const main = async () => {
    const app = express();
    const server = new qRPCServer<TestService>(new TestService());
    app.post('/rpc', QrpcParser.rpc(server));

    const httpServer = app.listen(0);
    await new Promise<void>(resolve => httpServer.once('listening', () => resolve()));
    const port = (httpServer.address() as any).port;

    const cf = new QrpcClientFactory(new FetchChannel(`http://127.0.0.1:${port}/rpc`), 'test');
    const rpc: any = cf.load();

    try {
        assert.strictEqual(await rpc.echoNumber(42), 42, 'plain number');
        assert.strictEqual(await rpc.concat('foo', 'bar'), 'foobar', 'plain strings');
        assert.strictEqual(await rpc.sum([1, 2, 3, 4]), 10, 'array argument');
        assert.strictEqual(await rpc.returnsUndefined(), undefined, 'undefined return');

        // Body-parser default limit was raised (previously 100kb -> 413).
        const bigPayload = 'x'.repeat(300 * 1024);
        assert.strictEqual(await rpc.payloadLength(bigPayload), bigPayload.length, 'large JSON payload accepted');

        const echoed = await rpc.echoBinary(Buffer.from([1, 2, 3]));
        assert.deepStrictEqual(await toBytes(echoed), [1, 2, 3], 'binary in -> binary out');
        assert.ok(Buffer.isBuffer(echoed), 'Buffer type restored');

        const f32 = new Float32Array([1.5, 2.5, -3.25]);
        const echoedF32 = await rpc.echoFloat32(f32);
        assert.ok(echoedF32 instanceof Float32Array, 'Float32Array type restored');
        assert.deepStrictEqual([...echoedF32], [1.5, 2.5, -3.25], 'Float32Array values preserved');

        const subBytes = new Uint8Array([
            0, 0, 0, 0,
            0, 0, 128, 63,
            0, 0, 0, 64,
        ]);
        const subView = new Float32Array(subBytes.buffer, 4, 2);
        const echoedSub = await rpc.echoFloat32(subView);
        assert.deepStrictEqual([...echoedSub], [1, 2], 'sub-view values preserved');

        const emptyF32 = await rpc.echoFloat32(new Float32Array(0));
        assert.ok(emptyF32 instanceof Float32Array, 'empty typed array type restored');
        assert.strictEqual(emptyF32.length, 0, 'empty typed array length');

        const made = await rpc.makeBinary();
        assert.deepStrictEqual(await toBytes(made), [1, 2, 3, 4], 'binary out only');

        const nested = await rpc.nested({
            name: 'demo',
            file: new Blob([Buffer.from([5, 6, 7])]),
            list: [new Blob([Buffer.from([8])])],
        });
        assert.strictEqual(nested.received.name, 'demo', 'nested plain value');
        assert.deepStrictEqual(await toBytes(nested.received.file), [5, 6, 7], 'nested binary');
        assert.deepStrictEqual(await toBytes(nested.received.list[0]), [8], 'binary inside array');
        assert.deepStrictEqual(await toBytes(nested.extra), [9, 9], 'binary alongside object');

        let threw = false;
        try {
            await rpc.boom();
        } catch (e: any) {
            threw = true;
            assert.ok(String(e.message).includes('kaboom'), 'remote error message propagated');
        }
        assert.ok(threw, 'remote error should throw');

        let unknownThrew = false;
        try {
            await rpc.doesNotExist();
        } catch (e: any) {
            unknownThrew = true;
            assert.ok(String(e.message).includes('No specified Method'), 'unknown method message populated');
            assert.ok(e instanceof QrpcError, 'unknown method throws QrpcError');
            assert.strictEqual(e.code, QrpcErrorCode.METHOD_NOT_FOUND, 'method not found code');
        }
        assert.ok(unknownThrew, 'unknown method should throw');

        console.log('all rpc tests passed');
    } finally {
        httpServer.close();
    }
};

main().catch(e => {
    console.error(e);
    process.exit(1);
});
