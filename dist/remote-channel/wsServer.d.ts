import type { Server as HttpServer, IncomingMessage } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import { QrpcDispatcher, rpcResponse } from '../interfaces';
import { QrpcErrorInfo } from '../errors';
import type { QrpcTaskRegistry } from '../tasks';
import { QrpcMetrics } from '../metrics';
import { QrpcPolicyOptions } from '../policy';
import { QrpcCancelStatus, QrpcCallMeta } from '../wsProtocol';
export interface QrpcWsVerifyInfo {
    origin: string | undefined;
    secure: boolean;
    req: IncomingMessage;
}
export interface QrpcWsServerOptions extends QrpcPolicyOptions<any, any> {
    /** Attach the internal WebSocketServer to an existing HTTP(S) server. */
    server?: HttpServer;
    /** Reuse an existing WebSocketServer instead of creating one. */
    wss?: WebSocketServer;
    /** Path used when attaching to `server` (default '/rpc'). */
    path?: string;
    maxPayload?: number;
    perMessageDeflate?: boolean;
    /** Restrict allowed Origin header values. '*' allows any origin. */
    allowedOrigins?: string[] | RegExp | ((origin: string | undefined) => boolean);
    /** Additional handshake check (return false to reject the connection). */
    verifyClient?: (info: QrpcWsVerifyInfo) => boolean;
    /** Runs connection context creation, e.g. for auth. */
    createContext?: (socket: WebSocket, req: IncomingMessage, connection: QrpcConnection) => any;
    /** Timeout for server-initiated push calls, in ms (0 = disabled). Default 30000. */
    pushTimeout?: number;
    /** Maximum pending server push calls per connection. Default 1024. */
    maxPendingPushes?: number;
    /** Maximum concurrent active calls/notifies per connection. Default 32. */
    maxConcurrentCalls?: number;
    /** Maximum concurrent active operations across the server process. Default 1024. */
    maxProcessConcurrentCalls?: number;
    /** Maximum queued calls per connection. Default 64. */
    maxQueuedCalls?: number;
    /** Maximum queued call bytes per connection. Default 4 MiB. */
    maxQueuedBytes?: number;
    /** Maximum queued calls across the process. Default 512. */
    maxProcessQueuedCalls?: number;
    /** Maximum queued call bytes across the process. Default 16 MiB. */
    maxProcessQueuedBytes?: number;
    /** Maximum active streams per connection. Default 16. */
    maxStreamsPerConnection?: number;
    /** Maximum active streams across the process. Default 256. */
    maxProcessStreams?: number;
    /** Maximum buffered bytes per stream. Default 1 MiB. */
    maxStreamBufferedBytes?: number;
    /** Stream idle timeout in ms; 0 disables. Default 30000. */
    streamIdleTimeoutMs?: number;
    /** Server-initiated heartbeat interval in ms (0 = disabled). Default 0. */
    heartbeatInterval?: number;
    /** Enable task/idempotency semantics for calls. */
    taskRegistry?: QrpcTaskRegistry;
    /** Optional metrics sink for dispatch/connection events. */
    metrics?: QrpcMetrics;
}
export interface QrpcStreamWriter {
    readonly id: string;
    write(data: any): Promise<void>;
    end(error?: QrpcErrorInfo): Promise<void>;
}
/**
 * Handle to a connected client. Lets the server push calls, open streams and
 * track in-flight cancellable calls.
 */
export interface QrpcInflightCall {
    readonly controller: AbortController;
    readonly supportsCancelling: boolean;
    cancelRequested: boolean;
    finalCancelStatus?: QrpcCancelStatus;
    finalResult?: any;
    finalError?: QrpcErrorInfo;
}
export interface QrpcConnection {
    readonly id: string;
    readonly socket: WebSocket;
    readonly context: any;
    readonly inflight: Map<string, QrpcInflightCall>;
    readonly pendingCount: number;
    readonly streamCount: number;
    readonly alive: boolean;
    call(method: string, args?: any[], additionID?: string): Promise<rpcResponse>;
    /** Fire-and-forget notification to the client (no result). */
    notify(method: string, args?: any[], additionID?: string): Promise<void>;
    openStream(meta?: QrpcCallMeta): QrpcStreamWriter;
    close(code?: number, reason?: string): void;
}
/**
 * WebSocket endpoint for a {@link qRPCServer}, protocol v2.
 */
export declare class QrpcWsServer<T> {
    private readonly qrpcServer;
    readonly type: 'websocket';
    readonly supportsServerPush = true;
    private readonly wss;
    private readonly ownsWss;
    private readonly connections;
    private readonly createContext?;
    private readonly verifyClient?;
    private readonly allowedOrigins?;
    private readonly pushTimeout;
    private readonly maxPendingPushes;
    private readonly maxConcurrentCalls;
    private readonly maxProcessConcurrentCalls;
    private readonly maxQueuedCalls;
    private readonly maxQueuedBytes;
    private readonly maxProcessQueuedCalls;
    private readonly maxProcessQueuedBytes;
    private readonly maxStreamsPerConnection;
    private readonly maxProcessStreams;
    private readonly maxStreamBufferedBytes;
    private readonly streamIdleTimeoutMs;
    private readonly callQueue;
    private queuedCallBytes;
    private readonly queuedByConnection;
    private activeOperations;
    private activeStreams;
    private readonly heartbeatInterval;
    private readonly taskRegistry?;
    private readonly metrics?;
    private readonly policy?;
    private readonly taskPolicy?;
    private readonly policyMode?;
    private readonly policyTimeoutMs?;
    private readonly afterCallTimeoutMs?;
    private readonly maxAuditQueue?;
    private readonly logger?;
    constructor(qrpcServer: QrpcDispatcher, options?: QrpcWsServerOptions);
    private verifyHandshake;
    private isOriginAllowed;
    get server(): WebSocketServer;
    getConnections(): QrpcConnection[];
    /** Push a call to a single connected client. */
    call(connectionId: string, method: string, args?: any[], additionID?: string): Promise<rpcResponse>;
    /** Push a call to every connected client. Rejected pushes become error responses. */
    broadcast(method: string, args?: any[], additionID?: string): Promise<rpcResponse[]>;
    /** Send a one-way notification to a single connected client. */
    notify(connectionId: string, method: string, args?: any[], additionID?: string): Promise<void>;
    /** Send a one-way notification to every connected client. */
    broadcastNotify(method: string, args?: any[], additionID?: string): Promise<void>;
    close(callback?: (err?: Error) => void): void;
    getStats(): {
        connections: number;
        inflight: number;
        pendingPushes: number;
        streams: number;
    };
    private emitConnectionGauge;
    private onConnection;
    private startServerHeartbeat;
    private handleMessage;
    private canStartOperation;
    private emitOverloaded;
    private removeQueuedCall;
    private removeQueuedForConnection;
    private dequeueQueuedCall;
    private drainCallQueue;
    private handleCall;
    private startCall;
    private handleNotify;
    private handleCancel;
}
//# sourceMappingURL=wsServer.d.ts.map