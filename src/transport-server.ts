import { QrpcDispatcher, QrpcServerTransport } from './interfaces';
import { HttpServerTransport, HttpServerTransportOptions } from './remote-channel/httpServer';
import { QrpcWsServer, QrpcWsServerOptions } from './remote-channel/wsServer';

export interface HttpTransportServerOptions extends HttpServerTransportOptions {
    type: 'http';
}

export interface WebSocketTransportServerOptions extends QrpcWsServerOptions {
    type: 'websocket';
}

export type ServerTransportOptions = HttpTransportServerOptions | WebSocketTransportServerOptions;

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

export { HttpServerTransport, QrpcWsServer };
export type { HttpServerTransportOptions, QrpcWsServerOptions };
