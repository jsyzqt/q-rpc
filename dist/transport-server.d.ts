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
export declare function createServerTransport<T = any>(qrpcServer: QrpcDispatcher, options: HttpTransportServerOptions): HttpServerTransport<T>;
export declare function createServerTransport<T = any>(qrpcServer: QrpcDispatcher, options: WebSocketTransportServerOptions): QrpcWsServer<T>;
export declare function createServerTransport<T = any>(qrpcServer: QrpcDispatcher, options: ServerTransportOptions): QrpcServerTransport<T>;
export { HttpServerTransport, QrpcWsServer };
export type { HttpServerTransportOptions, QrpcWsServerOptions };
//# sourceMappingURL=transport-server.d.ts.map