import { QrpcClientTransport, QrpcNotifyHandler, QrpcPushHandler, QrpcSendOptions, rpcRequest, rpcResponse } from '../interfaces';
import { QrpcErrorInfo } from '../errors';
import { WsBinaryType } from '../utils/wsFrame';
import { QrpcCancelAckMessageV2, QrpcCallMeta } from '../wsProtocol';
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
    /** Initial delay between reconnect attempts, in ms. Default: 1000. */
    reconnectInterval?: number;
    /** Maximum backoff delay, in ms. Default: 30000. */
    maxReconnectInterval?: number;
    /** Max reconnect attempts before giving up. Default: Infinity. */
    maxReconnectAttempts?: number;
    /** Per-call timeout in ms (covers connect + send + response). Default: 30000; 0 disables it. */
    requestTimeout?: number;
    /** Type used to materialize incoming binary values without metadata. Default: 'blob'. */
    binaryType?: WsBinaryType;
    protocols?: string | string[];
    /** WebSocket implementation, required in Node (e.g. the "ws" package). */
    WebSocket?: WebSocketConstructor;
    /** Full control over socket creation (e.g. to pass Node-only options). */
    createSocket?: (url: string, protocols?: string | string[]) => WebSocketLike;
    /** Maximum number of in-flight calls. Default: 1024. */
    maxPending?: number;
    /** Maximum bytes queued on the socket before rejecting new calls. Default: 32 MiB. */
    maxBufferedBytes?: number;
    /** Heartbeat interval in ms. Default: 15000; 0 disables heartbeats. */
    heartbeatInterval?: number;
    /** Time to wait for a pong before treating the connection as dead, in ms. Default: 5000. */
    heartbeatTimeout?: number;
    onOpen?: () => void;
    onClose?: (event: any) => void;
    onError?: (event: any) => void;
}
export interface QrpcClientStream {
    readonly id: string;
    readonly meta?: QrpcCallMeta;
    onData(handler: (data: any, seq: number) => void): void;
    onEnd(handler: (error?: QrpcErrorInfo) => void): void;
    cancel(): void;
}
/**
 * WebSocket transport channel using protocol v2.
 *
 * All calls are multiplexed over a single socket and correlated by id. The
 * channel supports server push (call), notify, cancel, heartbeat/ping-pong and
 * server-to-client streams.
 */
export declare class WebSocketChannel implements QrpcClientTransport {
    private readonly url;
    readonly type: 'websocket';
    readonly supportsServerPush = true;
    private socket?;
    private connecting?;
    private readonly pending;
    private readonly cancelWaiters;
    private readonly streams;
    private sendChain;
    private closedByUser;
    private reconnectAttempts;
    private pushHandler?;
    private notifyHandler?;
    private streamHandler?;
    private heartbeatTimer?;
    private heartbeatTimeoutTimer?;
    private pingId?;
    private autoReconnect;
    private readonly reconnectInterval;
    private readonly maxReconnectInterval;
    private readonly maxReconnectAttempts;
    private readonly requestTimeout;
    private readonly binaryType;
    private readonly maxPending;
    private readonly maxBufferedBytes;
    private readonly heartbeatInterval;
    private readonly heartbeatTimeout;
    private readonly protocols?;
    private readonly socketFactory;
    private readonly callbacks;
    constructor(url: string, options?: WebSocketChannelOptions);
    setAutoReconnect(enabled: boolean): void;
    getAutoReconnect(): boolean;
    onCall(handler: QrpcPushHandler): void;
    /** Register a handler for server-initiated one-way notifications. */
    onNotify(handler: QrpcNotifyHandler): void;
    /** Register a handler for server-initiated streams. */
    onStream(handler: (stream: QrpcClientStream) => void): void;
    connect(): Promise<void>;
    send(req: rpcRequest, options?: QrpcSendOptions): Promise<rpcResponse>;
    /** Fire-and-forget notification (no result expected). */
    notify(method: string, args?: any[], additionID?: string): Promise<void>;
    /** Request cooperative cancellation and await the final server ack. */
    cancel(id: string, reason?: string): Promise<QrpcCancelAckMessageV2>;
    getStats(): {
        connected: boolean;
        pending: number;
        bufferedAmount: number;
        reconnectAttempts: number;
    };
    close(code?: number, reason?: string): void;
    private enqueueSend;
    private waitForCapacity;
    private sendRaw;
    private ensureOpen;
    private backoffDelay;
    private connectWithRetry;
    private openOnce;
    private handleMessage;
    private toRpcResponse;
    private handleIncomingCall;
    private handleIncomingNotify;
    private handleStreamOpen;
    private handleStreamData;
    private handleStreamEnd;
    private startHeartbeat;
    private stopHeartbeat;
    private handlePong;
    private handleClose;
    private rejectAll;
}
//# sourceMappingURL=websocket.d.ts.map