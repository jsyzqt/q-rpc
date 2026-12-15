import assert from 'assert';
import http from 'http';
import { WebSocket, WebSocketServer } from 'ws';

import { QrpcClientFactory } from '../local';
import { qRPCServer } from '../remote';
import { WebSocketChannel } from '../local-channel/websocket';
import { QrpcWsServer } from '../remote-channel/wsServer';
import { QrpcError, QrpcErrorCode } from '../errors';

class V2Service {
    public notified: any[] = [];

    async ping() {
        return 'pong';
    }

    async notifyOnly(value: any) {
        this.notified.push(value);
    }

    async slow(ms: number) {
        const context = (this as any).__innerRpcObjects?.[2];
        const signal: AbortSignal | undefined = context?.signal;
        return new Promise<string>((resolve, reject) => {
            const timer = setTimeout(() => resolve('done'), ms);
            if (!signal) {
                return;
            }
            if (signal.aborted) {
                clearTimeout(timer);
                reject(new Error('aborted'));
                return;
            }
            signal.addEventListener('abort', () => {
                clearTimeout(timer);
                reject(new Error('aborted'));
            });
        });
    }
}

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

class ClientEvents {
    public events: any[] = [];
    public blocked: any[] = [];

    onEvent(data: any) {
        this.events.push(data);
    }

    onBlocked(data: any) {
        this.blocked.push(data);
    }
}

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

    const service = new V2Service();
    const wsServer = new QrpcWsServer(new qRPCServer<V2Service>(service), {
        wss,
        pushTimeout: 2000,
    });

    await new Promise<void>(resolve => httpServer.listen(0, () => resolve()));
    const port = (httpServer.address() as any).port;
    const url = `ws://127.0.0.1:${port}/rpc`;

    const channel = new WebSocketChannel(url, {
        WebSocket: WebSocket as any,
        binaryType: 'uint8array',
        heartbeatInterval: 50,
        heartbeatTimeout: 200,
    });
    const clientFactory = new QrpcClientFactory(channel, 'test');
    const clientEvents = new ClientEvents();
    clientFactory.expose(clientEvents, { methods: ['onEvent'] });
    const rpc: any = clientFactory.load();

    try {
        // Heartbeat ping/pong keeps the connection alive.
        assert.strictEqual(await rpc.ping(), 'pong', 'ping method');
        await wait(250);
        assert.strictEqual(await rpc.ping(), 'pong', 'connection alive after heartbeats');

        // Fire-and-forget notify.
        await channel.notify('notifyOnly', ['hello'], 'test');
        await wait(50);
        assert.deepStrictEqual(service.notified, ['hello'], 'notify delivered');

        // Server -> client one-way notifications.
        const [notifyConnection] = wsServer.getConnections();
        assert.ok(notifyConnection, 'connection available for server notify');
        await notifyConnection.notify('onEvent', ['server-notify']);
        await wait(50);
        assert.deepStrictEqual(clientEvents.events, ['server-notify'], 'server notify delivered');

        await wsServer.broadcastNotify('onEvent', ['broadcast-notify']);
        await wait(50);
        assert.deepStrictEqual(clientEvents.events, ['server-notify', 'broadcast-notify'], 'broadcast notify delivered');

        await notifyConnection.notify('onBlocked', ['should-not-run']);
        await wait(50);
        assert.deepStrictEqual(clientEvents.blocked, [], 'notify allowlist enforced');

        // Cooperative cancellation.
        const slowPromise = channel.send({
            mjRPCClient: '2.0',
            method: 'slow',
            args: [5000],
            additionID: 'test',
            id: 'cancel-me',
        });
        await wait(50);
        const ack = await channel.cancel('cancel-me', 'test');
        assert.strictEqual(ack.status, 'cancelled', 'cancel acknowledged');
        await assert.rejects(
            () => slowPromise,
            (e: any) => e instanceof QrpcError && e.code === QrpcErrorCode.CANCELLED,
            'cancelled call rejects with CANCELLED',
        );

        // Server-to-client stream.
        const chunks: any[] = [];
        let finishStream!: () => void;
        const streamEnded = new Promise<void>(resolve => { finishStream = resolve; });
        channel.onStream(stream => {
            stream.onData(data => chunks.push(data));
            stream.onEnd(() => finishStream());
        });

        const [connection] = wsServer.getConnections();
        assert.ok(connection, 'connection is tracked');
        const writer = connection.openStream({ label: 'adc' });
        await writer.write(Buffer.from([1, 2, 3]));
        await writer.write(new Float32Array([3.5, 4.5]));
        await writer.end();
        await streamEnded;

        assert.ok(Buffer.isBuffer(chunks[0]), 'stream Buffer restored');
        assert.deepStrictEqual([...chunks[0]], [1, 2, 3], 'stream Buffer values');
        assert.ok(chunks[1] instanceof Float32Array, 'stream Float32Array restored');
        assert.deepStrictEqual([...chunks[1]], [3.5, 4.5], 'stream Float32Array values');

        // In-flight call limit.
        const limited = new WebSocketChannel(url, {
            WebSocket: WebSocket as any,
            maxPending: 1,
            requestTimeout: 2000,
            heartbeatInterval: 0,
        });
        const first = limited.send({
            mjRPCClient: '2.0',
            method: 'slow',
            args: [150],
            additionID: 'test',
            id: 'limit-1',
        });
        await assert.rejects(
            () => limited.send({
                mjRPCClient: '2.0',
                method: 'slow',
                args: [150],
                additionID: 'test',
                id: 'limit-2',
            }),
            (e: any) => e instanceof QrpcError && e.code === QrpcErrorCode.OVERLOADED,
            'pending limit enforced',
        );
        await first;
        limited.close();

        console.log('all websocket v2 tests passed');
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
