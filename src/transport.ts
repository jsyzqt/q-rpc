import { QrpcClientTransport, QrpcDispatcher, QrpcServerTransport } from './interfaces';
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
 * Create a client transport by `type`. Overloads return the concrete channel so
 * transport-specific APIs (e.g. `WebSocketChannel.setAutoReconnect`) stay typed.
 */
export function createClientTransport(options: HttpClientTransportOptions): FetchChannel;
export function createClientTransport(options: WebSocketClientTransportOptions): WebSocketChannel;
export function createClientTransport(options: ClientTransportOptions): QrpcClientTransport;
export function createClientTransport(options: ClientTransportOptions): QrpcClientTransport {
    if (options.type === 'websocket') {
        return new WebSocketChannel(options.url, options);
    }
    return new FetchChannel(options.url, options);
}

/**
 * Create a server transport by `type`. Overloads return the concrete transport so
 * `.middleware` (HTTP) and push APIs (WebSocket) stay available without casts.
 */
export function createServerTransport<T = any>(qrpcServer: QrpcDispatcher, options: HttpTransportServerOptions): HttpServerTransport<T>;
export function createServerTransport<T = any>(qrpcServer: QrpcDispatcher, options: WebSocketTransportServerOptions): QrpcWsServer<T>;
export function createServerTransport<T = any>(qrpcServer: QrpcDispatcher, options: ServerTransportOptions): QrpcServerTransport<T>;
export function createServerTransport<T = any>(qrpcServer: QrpcDispatcher, options: ServerTransportOptions): QrpcServerTransport<T> {
    if (options.type === 'websocket') {
        return new QrpcWsServer(qrpcServer, options);
    }
    return new HttpServerTransport(qrpcServer, options);
}

// Re-exported for convenience so consumers can construct transports directly.
export { FetchChannel, WebSocketChannel, HttpServerTransport, QrpcWsServer };
export type { FetchChannelOptions, WebSocketChannelOptions, QrpcWsServerOptions, HttpServerTransportOptions };
