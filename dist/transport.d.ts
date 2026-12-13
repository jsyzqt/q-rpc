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
export declare function createClientTransport(options: HttpClientTransportOptions): FetchChannel;
export declare function createClientTransport(options: WebSocketClientTransportOptions): WebSocketChannel;
export declare function createClientTransport(options: ClientTransportOptions): QrpcClientTransport;
/**
 * Create a server transport by `type`. Overloads return the concrete transport so
 * `.middleware` (HTTP) and push APIs (WebSocket) stay available without casts.
 */
export declare function createServerTransport<T = any>(qrpcServer: QrpcDispatcher, options: HttpTransportServerOptions): HttpServerTransport<T>;
export declare function createServerTransport<T = any>(qrpcServer: QrpcDispatcher, options: WebSocketTransportServerOptions): QrpcWsServer<T>;
export declare function createServerTransport<T = any>(qrpcServer: QrpcDispatcher, options: ServerTransportOptions): QrpcServerTransport<T>;
export { FetchChannel, WebSocketChannel, HttpServerTransport, QrpcWsServer };
export type { FetchChannelOptions, WebSocketChannelOptions, QrpcWsServerOptions, HttpServerTransportOptions };
//# sourceMappingURL=transport.d.ts.map