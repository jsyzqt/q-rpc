import assert from 'assert';
import express from 'express';
import http from 'http';
import { WebSocket, WebSocketServer } from 'ws';

import { QrpcClientFactory } from '../local';
import { qRPCServer } from '../remote';
import { dispatchRequest } from '../remote-channel/dispatch';
import { QrpcParser } from '../remote-channel/qrpcParser';
import { QrpcWsServer } from '../remote-channel/wsServer';
import { AxoisChannel, dummyChannel } from '../local-channel/http';
import { DummyProtocol } from '../local-channel/dummyProtocol';
import { FetchChannel } from '../local-channel/fetch';
import { WebSocketChannel } from '../local-channel/websocket';
import { QrpcErrorCode } from '../errors';

class ChannelService {
    async add(a: number, b: number) {
        return a + b;
    }

    async byteSize(buf: any) {
        if (buf == null) {
            return 0;
        }
        if (typeof buf.byteLength === 'number') {
            return buf.byteLength;
        }
        if (typeof buf.size === 'number') {
            return buf.size;
        }
        if (typeof buf.length === 'number') {
            return buf.length;
        }
        return 0;
    }

    async echoBytes(buf: any) {
        return buf;
    }

    async makeBinary() {
        return Buffer.from([1, 2, 3]);
    }

    async ping() {
        return 'pong';
    }
}

const listen = (app: any): Promise<{ server: http.Server; port: number }> => {
    const server = app.listen(0, '127.0.0.1');
    return new Promise(resolve => {
        server.once('listening', () => {
            resolve({ server, port: (server.address() as any).port });
        });
    });
};

const closeServer = (server: http.Server) => new Promise<void>(resolve => server.close(() => resolve()));

const main = async () => {
    const service = new ChannelService();

    // 1. In-memory DummyProtocol / dummyChannel (binary passes through untouched).
    {
        const server = new qRPCServer<ChannelService>(service);
        const protocol = new DummyProtocol(async request => dispatchRequest(server, request));
        const rpc: any = new QrpcClientFactory(new dummyChannel(protocol)).load();
        assert.strictEqual(await rpc.add(2, 3), 5, 'dummy json call');
        const bytes = await rpc.echoBytes(Buffer.from([4, 5]));
        assert.deepStrictEqual([...bytes], [4, 5], 'dummy binary pass-through');
    }

    // 2. HTTP transport matrix.
    const app = express();
    const server = new qRPCServer<ChannelService>(service);
    app.post('/rpc', QrpcParser.rpc(server));
    const { server: httpServer, port } = await listen(app);
    const url = `http://127.0.0.1:${port}/rpc`;

    try {
        // AxoisChannel, JSON request.
        const axiosRpc: any = new QrpcClientFactory(new AxoisChannel(url, 'json')).load();
        assert.strictEqual(await axiosRpc.add(2, 3), 5, 'axios json request');

        // AxoisChannel, multipart request.
        const axiosMultipart: any = new QrpcClientFactory(new AxoisChannel(url, 'multipart')).load();
        assert.strictEqual(
            await axiosMultipart.byteSize(new Blob([Buffer.from([1, 2, 3, 4])])),
            4,
            'axios multipart request',
        );

        // AxoisChannel cannot decode a multipart response.
        await assert.rejects(
            () => axiosMultipart.makeBinary(),
            /cannot decode multipart response/i,
            'axios multipart response rejected',
        );

        // FetchChannel forced multipart even without binary arguments.
        const fetchForced: any = new QrpcClientFactory(new FetchChannel(url, { mode: 'multipart' })).load();
        assert.strictEqual(await fetchForced.add(1, 2), 3, 'fetch forced multipart');
    } finally {
        await closeServer(httpServer);
    }

    // 3. Multipart size limit is enforced by the configured multer limits.
    {
        const limitApp = express();
        const limitServer = new qRPCServer<ChannelService>(service);
        limitApp.post('/rpc', QrpcParser.rpc(limitServer, undefined, { limits: { fileSize: 8 } }));
        limitApp.use((err: any, req: any, res: any, next: any) => {
            res.status(413).json({
                isErr: true,
                error: {
                    code: QrpcErrorCode.INTERNAL_ERROR,
                    message: err?.message ?? 'too large',
                    origin: 'remote',
                },
            });
        });
        const { server: limitHttp, port: limitPort } = await listen(limitApp);
        try {
            const rpc: any = new QrpcClientFactory(new FetchChannel(`http://127.0.0.1:${limitPort}/rpc`)).load();
            await assert.rejects(
                () => rpc.byteSize(new Blob([Buffer.alloc(128)])),
                /HTTP 4\d\d|limit|too large|reset|aborted|failed/i,
                'upload larger than limit is rejected',
            );
        } finally {
            await closeServer(limitHttp);
        }
    }

    // 4. WebSocket createContext failure closes the connection.
    {
        const wss = new WebSocketServer({ noServer: true });
        const wsHttp = http.createServer();
        wsHttp.on('upgrade', (req, socket, head) => {
            wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
        });
        const wsServer = new QrpcWsServer(new qRPCServer<ChannelService>(service), {
            wss,
            createContext: () => { throw new Error('denied'); },
        });
        await new Promise<void>(resolve => wsHttp.listen(0, '127.0.0.1', () => resolve()));
        const wsPort = (wsHttp.address() as any).port;
        try {
            const channel = new WebSocketChannel(`ws://127.0.0.1:${wsPort}/rpc`, {
                WebSocket: WebSocket as any,
                requestTimeout: 2000,
            });
            const rpc: any = new QrpcClientFactory(channel).load();
            await assert.rejects(() => rpc.ping(), /WebSocket|closed|denied/i, 'createContext failure rejects');
            channel.close();
        } finally {
            await new Promise<void>(resolve => wsServer.close(() => resolve()));
            wss.close();
            await closeServer(wsHttp);
        }
    }

    // 5. Reconnect attempts are bounded.
    {
        const channel = new WebSocketChannel('ws://127.0.0.1:1/rpc', {
            WebSocket: WebSocket as any,
            autoReconnect: true,
            maxReconnectAttempts: 1,
            reconnectInterval: 10,
            requestTimeout: 2000,
        });
        const rpc: any = new QrpcClientFactory(channel).load();
        await assert.rejects(() => rpc.ping(), /WebSocket|ECONNREFUSED|timeout|closed/i, 'bounded reconnect rejects');
        channel.close();
    }

    console.log('all channel tests passed');
};

main().catch(e => {
    console.error(e);
    process.exit(1);
});
