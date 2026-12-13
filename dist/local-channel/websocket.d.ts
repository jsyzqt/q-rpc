import { QrpcClientTransport, QrpcPushHandler, rpcRequest, rpcResponse } from '../interfaces';
import { WsBinaryType } from '../utils/wsFrame';
/**
 * Minimal structural type satisfied by both the browser `WebSocket` and the
 * `ws` package client.
 */
export interface WebSocketLike {
    readyState: number;
    binaryType?: string;
    /** Bytes queued but not yet written. Used for backpressure. */
    bufferedAmount?: number;
    send(data: any): void;
    close(code?: number, reason?: string): void;
    onopen: ((event: any) => void) | null;
    onmessage: ((event: {
        data: any;
    }) => void) | null;
    onclose: ((event: any) => void) | null;
    onerror: ((event: any) => void) | null;
}
export type WebSocketConstructor = new (url: string, protocols?: string | string[]) => WebSocketLike;
export interface WebSocketChannelOptions {
    /** Automatically reconnect after an unexpected close. Default: false. */
    autoReconnect?: boolean;
    /** Delay between reconnect attempts, in ms. Default: 1000. */
    reconnectInterval?: number;
    /** Max reconnect attempts before giving up. Default: Infinity. */
    maxReconnectAttempts?: number;
    /** Per-call timeout in ms (covers connect + send + response). Default: 30000; 0 disables it. */
    requestTimeout?: number;
    /** Type used to materialize incoming binary values. Default: 'blob'. */
    binaryType?: WsBinaryType;
    protocols?: string | string[];
    /** WebSocket implementation, required in Node (e.g. the "ws" package). */
    WebSocket?: WebSocketConstructor;
    /** Full control over socket creation (e.g. to pass Node-only options). */
    createSocket?: (url: string, protocols?: string | string[]) => WebSocketLike;
    onOpen?: () => void;
    onClose?: (event: any) => void;
    onError?: (event: any) => void;
}
/**
 * WebSocket transport channel.
 *
 * All calls are multiplexed over a single socket and correlated by
 * `rpcRequest.id`. Binary data travels in both directions via the scheme B frame
 * codec ({@link encodeFrame} / {@link decodeFrame}).
 *
 * Auto-reconnect can be set at construction time or changed later with
 * {@link setAutoReconnect}. In-flight calls are always rejected when the socket
 * drops; the auto-reconnect behaviour only keeps the connection alive for
 * subsequent calls.
 */
export declare class WebSocketChannel implements QrpcClientTransport {
    private readonly url;
    readonly type: 'websocket';
    readonly supportsServerPush = true;
    private socket?;
    private connecting?;
    private readonly pending;
    private sendChain;
    private closedByUser;
    private reconnectAttempts;
    private pushHandler?;
    private autoReconnect;
    private readonly reconnectInterval;
    private readonly maxReconnectAttempts;
    private readonly requestTimeout;
    private readonly binaryType;
    private readonly protocols?;
    private readonly socketFactory;
    private readonly callbacks;
    constructor(url: string, options?: WebSocketChannelOptions);
    setAutoReconnect(enabled: boolean): void;
    getAutoReconnect(): boolean;
    /**
     * Register the handler for server-initiated calls (push). The handler runs
     * locally and its return value is sent back to the server.
     */
    onCall(handler: QrpcPushHandler): void;
    connect(): Promise<void>;
    send(req: rpcRequest): Promise<rpcResponse>;
    private enqueueSend;
    private waitForCapacity;
    close(code?: number, reason?: string): void;
    private ensureOpen;
    private connectWithRetry;
    private openOnce;
    private handleMessage;
    private handleIncomingCall;
    private handleClose;
    private rejectAll;
}
//# sourceMappingURL=websocket.d.ts.map