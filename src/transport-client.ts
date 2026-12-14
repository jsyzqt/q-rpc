import { QrpcClientTransport } from './interfaces';
import { FetchChannel, FetchChannelOptions } from './local-channel/fetch';
import { WebSocketChannel, WebSocketChannelOptions } from './local-channel/websocket';

export interface HttpClientTransportOptions extends FetchChannelOptions {
    type: 'http';
    url: string;
}

export interface WebSocketClientTransportOptions extends WebSocketChannelOptions {
    type: 'websocket';
    url: string;
}

export type ClientTransportOptions = HttpClientTransportOptions | WebSocketClientTransportOptions;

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

export { FetchChannel, WebSocketChannel };
export type { FetchChannelOptions, WebSocketChannelOptions };
