import assert from 'assert';
import http from 'http';
import { WebSocket, WebSocketServer } from 'ws';

import { QrpcClientFactory } from '../local';
import { qRPCServer } from '../remote';
import { WebSocketChannel } from '../local-channel/websocket';
import { QrpcWsServer } from '../remote-channel/wsServer';
import { QrpcError, QrpcErrorCode } from '../errors';

class TestService {
    async echoNumber(n: number) {
        return n;
    }

    async concat(a: string, b: string) {
        return a + b;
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

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

const main = async () => {
    const wss = new WebSocketServer({ noServer: true });
    const httpServer = http.createServer();
    httpServer.on('upgrade', (req, socket, head) => {
        if ((req.url || '').startsWith('/rpc')) {
            wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
        } else {
            socket.destroy();
        }
    });

    const server = new qRPCServer<TestService>(new TestService());
    const wsServer = new QrpcWsServer(server, { wss });

    await new Promise<void>(resolve => httpServer.listen(0, () => resolve()));
    const port = (httpServer.address() as any).port;
    const url = `ws://127.0.0.1:${port}/rpc`;

    const channel = new WebSocketChannel(url, {
        WebSocket: WebSocket as any,
        binaryType: 'uint8array',
        reconnectInterval: 100,
    });
    const cf = new QrpcClientFactory(channel, 'test');
    const rpc: any = cf.load();

    try {
        assert.strictEqual(await rpc.echoNumber(7), 7, 'plain number');
        assert.strictEqual(await rpc.concat('a', 'b'), 'ab', 'plain strings');

        // Duplicate ids are rejected before touching the pending map.
        const dupRequest = {
            mjRPCClient: '0.1b',
            method: 'echoNumber',
            args: [1],
            additionID: 'test',
            id: 'duplicate-id-test',
        };
        const firstDuplicate = channel.send(dupRequest);
        await assert.rejects(
            () => channel.send(dupRequest),
            (e: any) => e instanceof QrpcError && e.code === QrpcErrorCode.DUPLICATE_REQUEST_ID,
            'duplicate request id rejected',
        );
        await firstDuplicate;

        assert.deepStrictEqual(await toBytes(await rpc.echoBinary(Buffer.from([1, 2, 3]))), [1, 2, 3], 'binary in -> out');

        const wsF32 = await rpc.echoFloat32(new Float32Array([1.5, 2.5]));
        assert.ok(wsF32 instanceof Float32Array, 'Float32Array type restored over WS');
        assert.deepStrictEqual([...wsF32], [1.5, 2.5], 'Float32Array values over WS');
        assert.deepStrictEqual(await toBytes(await rpc.makeBinary()), [1, 2, 3, 4], 'binary out only');

        const nested = await rpc.nested({
            name: 'x',
            file: new Blob([Buffer.from([5, 6])]),
            list: [Buffer.from([7])],
        });
        assert.strictEqual(nested.received.name, 'x', 'nested plain value');
        assert.deepStrictEqual(await toBytes(nested.received.file), [5, 6], 'nested binary');
        assert.deepStrictEqual(await toBytes(nested.received.list[0]), [7], 'binary inside array');
        assert.deepStrictEqual(await toBytes(nested.extra), [9, 9], 'binary alongside object');

        const concurrent = await Promise.all([rpc.echoNumber(1), rpc.echoNumber(2), rpc.concat('x', 'y')]);
        assert.deepStrictEqual(concurrent, [1, 2, 'xy'], 'multiplexed concurrent calls');

        let threw = false;
        try {
            await rpc.boom();
        } catch (e: any) {
            threw = true;
            assert.ok(String(e.message).includes('kaboom'), 'remote error propagated');
        }
        assert.ok(threw, 'remote error should throw');

        assert.strictEqual(channel.getAutoReconnect(), false, 'auto reconnect default off');
        channel.setAutoReconnect(true);
        assert.strictEqual(channel.getAutoReconnect(), true, 'setAutoReconnect toggles');

        wss.clients.forEach(client => client.terminate());
        await wait(100);
        assert.strictEqual(await rpc.echoNumber(99), 99, 'reconnects after unexpected close');

        const badChannel = new WebSocketChannel('ws://127.0.0.1:1/rpc', { WebSocket: WebSocket as any });
        const badRpc: any = new QrpcClientFactory(badChannel, 'x').load();
        let failed = false;
        try {
            await badRpc.echoNumber(1);
        } catch (e) {
            failed = true;
        }
        assert.ok(failed, 'unreachable server should reject');
        badChannel.close();

        console.log('all websocket tests passed');
    } finally {
        channel.close();
        await new Promise<void>(resolve => wsServer.close(() => resolve()));
        wss.close();
        await new Promise<void>(resolve => httpServer.close(() => resolve()));
    }
};

main().catch(e => {
    console.error(e);
    process.exit(1);
});
