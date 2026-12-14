import assert from 'assert';
import { WebSocket, WebSocketServer } from 'ws';

import { qRPCServer } from '../remote';
import { QrpcServiceRegistry } from '../registry';
import { createClientTransport, createServerTransport } from '../transport';
import { FetchChannel } from '../local-channel/fetch';
import { WebSocketChannel } from '../local-channel/websocket';
import { HttpServerTransport } from '../remote-channel/httpServer';
import { QrpcWsServer } from '../remote-channel/wsServer';
import { dispatchRequest } from '../remote-channel/dispatch';
import { QrpcErrorCode } from '../errors';
import { ClientChannel, RemoteChannel } from '../core';
import { rpcRequest } from '../interfaces';

const makeRequest = (method: string, args: any[] = [], additionID = 'default', id = 'id'): rpcRequest => ({
    mjRPCClient: '0.1b',
    method,
    args,
    additionID,
    id,
});

class MathService {
    async add(a: number, b: number) {
        return a + b;
    }
}

class TextService {
    async upper(value: string) {
        return value.toUpperCase();
    }
}

class PingService {
    async ping() {
        return 'pong';
    }
}

const main = async () => {
    // 1. Factory overloads return concrete transports.
    const httpChannel = createClientTransport({ type: 'http', url: 'http://example.test/rpc' });
    assert.ok(httpChannel instanceof FetchChannel, 'http client transport is FetchChannel');

    const wsChannel = createClientTransport({
        type: 'websocket',
        url: 'ws://example.test/rpc',
        WebSocket: WebSocket as any,
    });
    assert.ok(wsChannel instanceof WebSocketChannel, 'ws client transport is WebSocketChannel');
    wsChannel.setAutoReconnect(false); // available without a cast
    wsChannel.close();

    const dispatcher = new qRPCServer<PingService>(new PingService());

    const httpTransport = createServerTransport(dispatcher, { type: 'http' });
    assert.ok(httpTransport instanceof HttpServerTransport, 'http server transport');
    assert.ok(Array.isArray(httpTransport.middleware), 'http middleware is exposed');

    const wss = new WebSocketServer({ noServer: true });
    const wsTransport = createServerTransport(dispatcher, { type: 'websocket', wss });
    assert.ok(wsTransport instanceof QrpcWsServer, 'ws server transport');
    assert.strictEqual(typeof wsTransport.broadcast, 'function', 'push API exposed');
    wsTransport.close();
    wss.close();

    // 2. Multi-service registry routes by additionID.
    const registry = new QrpcServiceRegistry()
        .register('math', new MathService())
        .register('text', new TextService());

    assert.strictEqual(
        (await dispatchRequest(registry, makeRequest('add', [2, 3], 'math'))).remoteReturned,
        5,
        'routes to math service',
    );
    assert.strictEqual(
        (await dispatchRequest(registry, makeRequest('upper', ['hi'], 'text'))).remoteReturned,
        'HI',
        'routes to text service',
    );

    const unknown = await dispatchRequest(registry, makeRequest('add', [1, 2], 'nope'));
    assert.strictEqual(unknown.isErr, true, 'unknown additionID rejected');
    assert.strictEqual(unknown.error?.code, QrpcErrorCode.SERVICE_NOT_FOUND, 'unknown additionID => service not found');
    const directUnknown = await registry.parseMethod(makeRequest('add', [1, 2], 'nope'));
    assert.strictEqual(directUnknown.error?.code, QrpcErrorCode.SERVICE_NOT_FOUND, 'unknown additionID => 404 mapping');

    const fallbackRegistry = new QrpcServiceRegistry().setDefault(new PingService());
    assert.strictEqual(
        (await dispatchRequest(fallbackRegistry, makeRequest('ping', [], 'anything'))).remoteReturned,
        'pong',
        'falls back to default service',
    );

    // 3. Optional client-version negotiation.
    const strict = new qRPCServer<PingService>(new PingService(), { supportedClientVersions: ['2.0'] });
    const oldClient = await dispatchRequest(strict, makeRequest('ping'));
    assert.strictEqual(oldClient.isErr, true, 'old client version rejected');
    assert.strictEqual(oldClient.error?.code, QrpcErrorCode.UNSUPPORTED_VERSION, 'version error code');
    assert.ok(String(oldClient.error?.message).includes('Unsupported client version'), 'version error surfaced');

    const newClient = await dispatchRequest(strict, { ...makeRequest('ping'), mjRPCClient: '2.0' });
    assert.strictEqual(newClient.remoteReturned, 'pong', 'supported version accepted');

    // 3b. Server-side method allowlist.
    class Device {
        async read() { return 'read'; }
        async write() { return 'write'; }
        internal() { return 'internal'; }
    }
    const restricted = new qRPCServer<Device>(new Device(), { methods: ['read'] });
    assert.strictEqual((await dispatchRequest(restricted, makeRequest('read'))).remoteReturned, 'read', 'allowed method');
    assert.strictEqual((await dispatchRequest(restricted, makeRequest('write'))).isErr, true, 'blocked method');
    assert.strictEqual((await dispatchRequest(restricted, makeRequest('internal'))).isErr, true, 'internal method blocked');
    const emptyAllowlist = new qRPCServer<Device>(new Device(), { methods: [] });
    assert.strictEqual((await dispatchRequest(emptyAllowlist, makeRequest('read'))).isErr, true, 'empty allowlist exposes nothing');

    // 4. Namespace exports are consistent.
    assert.strictEqual(typeof (ClientChannel as any).FetchChannel, 'function', 'ClientChannel.FetchChannel');
    assert.strictEqual(typeof (ClientChannel as any).WebSocketChannel, 'function', 'ClientChannel.WebSocketChannel');
    assert.strictEqual(typeof (ClientChannel as any).AxoisChannel, 'function', 'ClientChannel.AxoisChannel');
    assert.strictEqual(typeof (RemoteChannel as any).QrpcWsServer, 'function', 'RemoteChannel.QrpcWsServer');
    assert.strictEqual(typeof (RemoteChannel as any).HttpServerTransport, 'function', 'RemoteChannel.HttpServerTransport');
    assert.strictEqual(typeof (RemoteChannel as any).QrpcParser.rpc, 'function', 'RemoteChannel.QrpcParser.rpc');

    console.log('all p4 design tests passed');
};

main().catch(e => {
    console.error(e);
    process.exit(1);
});
