import { qRPCServer } from './remote';
import { QrpcClientTransport, QrpcServerTransport } from './interfaces';
import { FetchChannel, FetchChannelOptions } from './local-channel/fetch';
import { WebSocketChannel, WebSocketChannelOptions } from './local-channel/websocket';
import { HttpServerTransport, HttpServerTransportOptions } from './remote-channel/httpServer';
import { QrpcWsServer, QrpcWsServerOptions } from './remote-channel/wsServer';

export interface HttpClientTransportOptions extends FetchChannelOptions {
    type: 'http';
    url: string;
}

export interface WebSocketClientTransportOptions extends WebSocketChannelOptions {
    type: 'websocket';
    url: string;
}

export type ClientTransportOptions = HttpClientTransportOptions | WebSocketClientTransportOptions;

export interface HttpTransportServerOptions extends HttpServerTransportOptions {
    type: 'http';
}

export interface WebSocketTransportServerOptions extends QrpcWsServerOptions {
    type: 'websocket';
}

export type ServerTransportOptions = HttpTransportServerOptions | WebSocketTransportServerOptions;

/**
 * Create a client transport by `type`. Both transports implement the same
 * {@link QrpcClientTransport} contract, so callers only choose the transport.
 */
export function createClientTransport(options: ClientTransportOptions): QrpcClientTransport {
    if (options.type === 'websocket') {
        return new WebSocketChannel(options.url, options);
    }
    return new FetchChannel(options.url, options);
}

/**
 * Create a server transport by `type`. Both transports implement the same
 * {@link QrpcServerTransport} contract; only WebSocket supports server push.
 */
export function createServerTransport<T>(qrpcServer: qRPCServer<T>, options: ServerTransportOptions): QrpcServerTransport<T> {
    if (options.type === 'websocket') {
        return new QrpcWsServer(qrpcServer, options);
    }
    return new HttpServerTransport(qrpcServer, options);
}

// Re-exported for convenience so consumers can construct transports directly.
export { FetchChannel, WebSocketChannel, HttpServerTransport, QrpcWsServer };
export type { FetchChannelOptions, WebSocketChannelOptions, QrpcWsServerOptions, HttpServerTransportOptions };
