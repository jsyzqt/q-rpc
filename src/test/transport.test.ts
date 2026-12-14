import assert from 'assert';
import http from 'http';
import { WebSocket, WebSocketServer } from 'ws';

import { QrpcClientFactory } from '../local';
import { qRPCServer } from '../remote';
import { WebSocketChannel } from '../local-channel/websocket';
import { QrpcWsServer } from '../remote-channel/wsServer';
import { createClientTransport, createServerTransport } from '../transport';
import { QrpcErrorCode } from '../errors';

class ServerService {
    async ping() {
        return 'pong';
    }
}

class ClientService {
    public events: string[] = [];

    async notify(message: string) {
        this.events.push(message);
        return `ack:${message}`;
    }

    async echoBytes(data: any) {
        return data;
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
    const wss = new WebSocketServer({ noServer: true });
    const httpServer = http.createServer();
    httpServer.on('upgrade', (req, socket, head) => {
        if ((req.url || '').startsWith('/rpc')) {
            wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
        } else {
            socket.destroy();
        }
    });

    const server = new qRPCServer<ServerService>(new ServerService());
    const wsServer = new QrpcWsServer(server, { wss, pushTimeout: 2000 });

    await new Promise<void>(resolve => httpServer.listen(0, () => resolve()));
    const port = (httpServer.address() as any).port;
    const url = `ws://127.0.0.1:${port}/rpc`;

    const channel = new WebSocketChannel(url, { WebSocket: WebSocket as any, binaryType: 'uint8array' });
    const cf = new QrpcClientFactory(channel, 'test');
    const clientService = new ClientService();
    cf.expose(clientService, { methods: ['notify', 'echoBytes'] });
    const rpc: any = cf.load();

    try {
        assert.strictEqual(cf.supportsServerPush, true, 'ws transport supports push');
        assert.strictEqual(await rpc.ping(), 'pong', 'client -> server call still works');

        const broadcast = await wsServer.broadcast('notify', ['hello']);
        assert.strictEqual(broadcast.length, 1, 'one connected client');
        assert.strictEqual(broadcast[0].isErr, false, 'push succeeded');
        assert.strictEqual(broadcast[0].remoteReturned, 'ack:hello', 'push result returned');
        assert.deepStrictEqual(clientService.events, ['hello'], 'client handler ran');

        const connections = wsServer.getConnections();
        assert.strictEqual(connections.length, 1, 'connection tracked');
        const direct = await connections[0].call('notify', ['direct']);
        assert.strictEqual(direct.remoteReturned, 'ack:direct', 'targeted push');

        const binary = await wsServer.broadcast('echoBytes', [Buffer.from([1, 2, 3])]);
        assert.deepStrictEqual(await toBytes(binary[0].remoteReturned), [1, 2, 3], 'binary push both ways');

        const forbidden = await wsServer.broadcast('forbiddenMethod', []);
        assert.strictEqual(forbidden[0].isErr, true, 'disallowed push rejected');
        assert.strictEqual(forbidden[0].error?.code, QrpcErrorCode.FORBIDDEN, 'disallowed push code');

        await assert.rejects(() => wsServer.call('missing', 'notify', ['x']), /Unknown connection/, 'unknown connection rejects');

        // Unified factory
        const httpTransport = createServerTransport(new qRPCServer(new ServerService()), { type: 'http' });
        assert.strictEqual(httpTransport.type, 'http', 'http server transport kind');
        assert.strictEqual(httpTransport.supportsServerPush, false, 'http cannot push');
        httpTransport.close();

        const httpChannel = createClientTransport({ type: 'http', url: 'http://127.0.0.1:1/rpc' });
        assert.strictEqual(httpChannel.type, 'http', 'http client transport kind');
        assert.strictEqual(httpChannel.supportsServerPush, false, 'http client cannot push');
        assert.throws(() => new QrpcClientFactory(httpChannel).expose({}), /does not support server push/, 'expose rejected on http');

        const wsChannel = createClientTransport({ type: 'websocket', url, WebSocket: WebSocket as any });
        assert.strictEqual(wsChannel.type, 'websocket', 'ws client transport kind');
        assert.strictEqual(wsChannel.supportsServerPush, true, 'ws client can push');
        wsChannel.close?.();

        console.log('all transport tests passed');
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
