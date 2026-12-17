import type { Server as HttpServer, IncomingMessage } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import { QrpcDispatcher, rpcRequest, rpcResponse } from '../interfaces';
import { QrpcError, QrpcErrorCode, QrpcErrorInfo } from '../errors';
import { encodeFrame, decodeFrame, toUint8Array } from '../utils/wsFrame';
import { getUniqueID } from '../utils/random-id';
import { dispatchCall, rpcErrorResponse } from './dispatch';
import { estimateTaskResultBytes } from '../tasks';
import type { QrpcTaskRegistry } from '../tasks';
import { QrpcMetricName, QrpcMetrics, emitQrpcMetric } from '../metrics';
import { emitQrpcLog } from '../utils/redaction';
import {
    QrpcPolicyOptions,
    QrpcWsPolicyInput,
    TaskPolicy,
    ServerPolicy,
    validatePolicyOptions,
} from '../policy';
import {
    QRPC_PROTOCOL_VERSION,
    isQrpcMessageV2,
    QrpcMessageV2,
    QrpcCallMessageV2,
    QrpcResultMessageV2,
    QrpcNotifyMessageV2,
    QrpcCancelMessageV2,
    QrpcCancelAckMessageV2,
    QrpcCancelStatus,
    QRPC_CANCEL_CANCELLING_CAPABILITY,
    QrpcPingMessageV2,
    QrpcPongMessageV2,
    QrpcStreamCancelMessageV2,
    QrpcCallMeta,
} from '../wsProtocol';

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

interface PendingPush {
    resolve: (value: rpcResponse) => void;
    reject: (reason?: any) => void;
    timer?: ReturnType<typeof setTimeout>;
}

export interface QrpcStreamWriter {
    readonly id: string;
    write(data: any): Promise<void>;
    end(error?: QrpcErrorInfo): Promise<void>;
}

const cancelStatusForResponse = (response: rpcResponse): QrpcCancelStatus => {
    if (!response.isErr) {
        return 'completed';
    }
    if (response.error?.code === QrpcErrorCode.TASK_STATE_UNKNOWN) {
        return 'unknown';
    }
    return 'cancelled';
};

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

interface StreamLimits {
    maxStreams: number;
    maxBufferedBytes: number;
    idleTimeoutMs: number;
    acquire: () => boolean;
    release: () => void;
    onReject?: (reason: string) => void;
}

interface StreamState {
    closed: boolean;
    released: boolean;
    bufferedBytes: number;
    idleTimer?: ReturnType<typeof setTimeout>;
}

class WsConnection implements QrpcConnection {
    public readonly id = getUniqueID();
    public context: any;
    public alive = true;
    public readonly inflight = new Map<string, QrpcInflightCall>();
    public readonly pendingCallIds = new Set<string>();
    public notifyInFlight = 0;

    private readonly pending = new Map<string, PendingPush>();
    private readonly streams = new Map<string, StreamState>();
    // Serialize sends per connection; awaiting the socket send callback applies
    // backpressure so large payloads / slow clients do not grow memory unbounded.
    private sendChain: Promise<void> = Promise.resolve();

    constructor(
        public readonly socket: WebSocket,
        public readonly req: IncomingMessage,
        private readonly pushTimeout: number,
        private readonly maxPendingPushes: number,
        private readonly streamLimits?: StreamLimits,
    ) { }

    public call(method: string, args: any[] = [], additionID: string = 'server'): Promise<rpcResponse> {
        if (this.pending.size >= this.maxPendingPushes) {
            return Promise.reject(new QrpcError({
                code: QrpcErrorCode.OVERLOADED,
                message: `Too many pending push calls (${this.pending.size}).`,
                origin: 'transport',
            }));
        }

        let id = `srv_${getUniqueID()}`;
        while (this.pending.has(id)) {
            id = `srv_${getUniqueID()}`;
        }

        const message: QrpcCallMessageV2 = {
            v: QRPC_PROTOCOL_VERSION,
            type: 'call',
            id,
            service: additionID,
            method,
            args,
            meta: this.pushTimeout > 0 ? { timeout: this.pushTimeout } : undefined,
        };

        return new Promise<rpcResponse>((resolve, reject) => {
            const entry: PendingPush = { resolve, reject };
            if (this.pushTimeout > 0) {
                entry.timer = setTimeout(() => {
                    this.pending.delete(id);
                    reject(new QrpcError({
                        code: QrpcErrorCode.TIMEOUT,
                        message: `Server push timeout after ${this.pushTimeout}ms.`,
                        origin: 'transport',
                    }));
                }, this.pushTimeout);
            }
            this.pending.set(id, entry);

            this.send(message).then(
                () => { },
                (e) => {
                    this.pending.delete(id);
                    if (entry.timer) {
                        clearTimeout(entry.timer);
                    }
                    reject(e);
                },
            );
        });
    }

    public notify(method: string, args: any[] = [], additionID: string = 'server'): Promise<void> {
        return this.send({
            v: QRPC_PROTOCOL_VERSION,
            type: 'notify',
            service: additionID,
            method,
            args,
        });
    }

    private releaseStream(state: StreamState): void {
        if (state.released) {
            return;
        }
        state.released = true;
        if (state.idleTimer !== undefined) {
            clearTimeout(state.idleTimer);
            state.idleTimer = undefined;
        }
        this.streamLimits?.release();
    }

    private closeStreamState(id: string, state: StreamState): void {
        if (state.closed) {
            return;
        }
        state.closed = true;
        this.streams.delete(id);
        this.releaseStream(state);
    }

    private resetStreamIdleTimer(id: string, state: StreamState, seqRef: { value: number }): void {
        if (!this.streamLimits || this.streamLimits.idleTimeoutMs <= 0) {
            return;
        }
        if (state.idleTimer !== undefined) {
            clearTimeout(state.idleTimer);
        }
        state.idleTimer = setTimeout(() => {
            if (state.closed) {
                return;
            }
            const error: QrpcErrorInfo = {
                code: QrpcErrorCode.TIMEOUT,
                message: 'Stream idle timeout.',
                origin: 'transport',
            };
            this.closeStreamState(id, state);
            void this.send({
                v: QRPC_PROTOCOL_VERSION,
                type: 'stream-end',
                id,
                seq: seqRef.value,
                error,
            }).catch(() => undefined);
        }, this.streamLimits.idleTimeoutMs);
        if (typeof (state.idleTimer as any).unref === 'function') {
            (state.idleTimer as any).unref();
        }
    }

    public openStream(meta?: QrpcCallMeta): QrpcStreamWriter {
        const limits = this.streamLimits;
        if (limits) {
            if (limits.maxStreams > 0 && this.streams.size >= limits.maxStreams) {
                limits.onReject?.('max_streams_connection');
                throw new QrpcError({
                    code: QrpcErrorCode.OVERLOADED,
                    message: 'Too many active streams on this connection.',
                    origin: 'transport',
                });
            }
            if (!limits.acquire()) {
                limits.onReject?.('max_streams_process');
                throw new QrpcError({
                    code: QrpcErrorCode.OVERLOADED,
                    message: 'Too many active streams.',
                    origin: 'transport',
                });
            }
        }
        const id = `stream_${getUniqueID()}`;
        let seq = 0;
        const seqRef = { value: 0 };
        const state: StreamState = { closed: false, released: false, bufferedBytes: 0 };
        this.streams.set(id, state);
        this.resetStreamIdleTimer(id, state, seqRef);

        void this.send({
            v: QRPC_PROTOCOL_VERSION,
            type: 'stream-open',
            id,
            meta,
        }).catch(() => {
            this.closeStreamState(id, state);
        });

        return {
            id,
            write: async (data: any) => {
                if (state.closed) {
                    return;
                }
                const bytes = estimateTaskResultBytes(data);
                const maxBuffered = limits?.maxBufferedBytes ?? 0;
                if (maxBuffered > 0 && state.bufferedBytes + bytes > maxBuffered) {
                    const error: QrpcErrorInfo = {
                        code: QrpcErrorCode.OVERLOADED,
                        message: 'Stream buffer limit exceeded.',
                        origin: 'transport',
                    };
                    this.closeStreamState(id, state);
                    limits?.onReject?.('max_stream_buffer');
                    await this.send({
                        v: QRPC_PROTOCOL_VERSION,
                        type: 'stream-end',
                        id,
                        seq: seqRef.value,
                        error,
                    }).catch(() => undefined);
                    throw new QrpcError({
                        code: QrpcErrorCode.OVERLOADED,
                        message: 'Stream buffer limit exceeded.',
                        origin: 'transport',
                    });
                }
                state.bufferedBytes += bytes;
                this.resetStreamIdleTimer(id, state, seqRef);
                const currentSeq = seq++;
                seqRef.value = seq;
                try {
                    await this.send({
                        v: QRPC_PROTOCOL_VERSION,
                        type: 'stream-data',
                        id,
                        seq: currentSeq,
                        data,
                    });
                } finally {
                    state.bufferedBytes = Math.max(0, state.bufferedBytes - bytes);
                    if (!state.closed) {
                        this.resetStreamIdleTimer(id, state, seqRef);
                    }
                }
            },
            end: async (error?: QrpcErrorInfo) => {
                if (state.closed) {
                    return;
                }
                this.closeStreamState(id, state);
                await this.send({
                    v: QRPC_PROTOCOL_VERSION,
                    type: 'stream-end',
                    id,
                    seq: seqRef.value,
                    error,
                });
            },
        };
    }

    public handleStreamCancel(id: string): void {
        const state = this.streams.get(id);
        if (state) {
            this.closeStreamState(id, state);
        }
    }

    public get pendingCount(): number {
        return this.pending.size;
    }

    public get streamCount(): number {
        return this.streams.size;
    }

    public sendRaw(message: QrpcMessageV2): Promise<void> {
        return this.send(message);
    }

    public close(code?: number, reason?: string): void {
        this.socket.close(code, reason);
    }

    public async sendResult(id: string, response: rpcResponse): Promise<void> {
        const message: QrpcResultMessageV2 = response.isErr
            ? {
                v: QRPC_PROTOCOL_VERSION,
                type: 'result',
                id,
                error: response.error,
            }
            : {
                v: QRPC_PROTOCOL_VERSION,
                type: 'result',
                id,
                result: response.remoteReturned,
            };
        await this.send(message);
    }

    public handleResult(id: string, message: QrpcResultMessageV2): void {
        const entry = this.pending.get(id);
        if (!entry) {
            return;
        }
        this.pending.delete(id);
        if (entry.timer) {
            clearTimeout(entry.timer);
        }
        entry.resolve(message.error
            ? { isErr: true, error: message.error }
            : { isErr: false, remoteReturned: message.result });
    }

    public rejectAll(reason: any): void {
        for (const entry of this.pending.values()) {
            if (entry.timer) {
                clearTimeout(entry.timer);
            }
            entry.reject(reason);
        }
        this.pending.clear();
        for (const [id, state] of this.streams) {
            this.closeStreamState(id, state);
        }
        this.streams.clear();
        // End request-level waits on disconnect, but do not confuse this with
        // an explicit task cancellation request handled by the task registry.
        for (const inflight of this.inflight.values()) {
            if (!inflight.controller.signal.aborted) {
                inflight.controller.abort();
            }
        }
    }

    private send(message: QrpcMessageV2): Promise<void> {
        const run = this.sendChain.then(
            () => this.writeEncoded(message),
            () => this.writeEncoded(message),
        );
        this.sendChain = run.then(() => undefined, () => undefined);
        return run;
    }

    private async writeEncoded(message: QrpcMessageV2): Promise<void> {
        const frame = await encodeFrame(message);
        await this.writeFrame(frame);
    }

    private writeFrame(frame: Uint8Array): Promise<void> {
        if (this.socket.readyState !== WebSocket.OPEN) {
            return Promise.reject(new QrpcError({
                code: QrpcErrorCode.CONNECTION_CLOSED,
                message: 'WebSocket is not open.',
                origin: 'transport',
            }));
        }
        return new Promise<void>((resolve, reject) => {
            this.socket.send(frame, err => err ? reject(err) : resolve());
        });
    }
}

/**
 * WebSocket endpoint for a {@link qRPCServer}, protocol v2.
 */
export class QrpcWsServer<T> {
    public readonly type = 'websocket' as const;
    public readonly supportsServerPush = true;

    private readonly wss: WebSocketServer;
    private readonly ownsWss: boolean;
    private readonly connections = new Map<string, WsConnection>();
    private readonly createContext?: QrpcWsServerOptions['createContext'];
    private readonly verifyClient?: QrpcWsServerOptions['verifyClient'];
    private readonly allowedOrigins?: QrpcWsServerOptions['allowedOrigins'];
    private readonly pushTimeout: number;
    private readonly maxPendingPushes: number;
    private readonly maxConcurrentCalls: number;
    private readonly maxProcessConcurrentCalls: number;
    private readonly maxQueuedCalls: number;
    private readonly maxQueuedBytes: number;
    private readonly maxProcessQueuedCalls: number;
    private readonly maxProcessQueuedBytes: number;
    private readonly maxStreamsPerConnection: number;
    private readonly maxProcessStreams: number;
    private readonly maxStreamBufferedBytes: number;
    private readonly streamIdleTimeoutMs: number;
    private readonly callQueue: Array<{ connection: WsConnection; message: QrpcCallMessageV2; bytes: number }> = [];
    private queuedCallBytes = 0;
    private readonly queuedByConnection = new Map<WsConnection, { count: number; bytes: number }>();
    private activeOperations = 0;
    private activeStreams = 0;
    private readonly heartbeatInterval: number;
    private readonly taskRegistry?: QrpcTaskRegistry;
    private readonly metrics?: QrpcMetrics;
    private readonly policy?: ServerPolicy<any, any>;
    private readonly taskPolicy?: TaskPolicy<any>;
    private readonly policyMode?: QrpcPolicyOptions['policyMode'];
    private readonly policyTimeoutMs?: number;
    private readonly afterCallTimeoutMs?: number;
    private readonly maxAuditQueue?: number;
    private readonly logger?: QrpcPolicyOptions['logger'];

    constructor(private readonly qrpcServer: QrpcDispatcher, options: QrpcWsServerOptions = {}) {
        validatePolicyOptions(options, qrpcServer);
        this.createContext = options.createContext;
        this.verifyClient = options.verifyClient;
        this.allowedOrigins = options.allowedOrigins;
        this.pushTimeout = options.pushTimeout ?? 30000;
        this.maxPendingPushes = options.maxPendingPushes ?? 1024;
        this.maxConcurrentCalls = options.maxConcurrentCalls ?? 32;
        this.maxProcessConcurrentCalls = options.maxProcessConcurrentCalls ?? 1024;
        this.maxQueuedCalls = options.maxQueuedCalls ?? 64;
        this.maxQueuedBytes = options.maxQueuedBytes ?? 4 * 1024 * 1024;
        this.maxProcessQueuedCalls = options.maxProcessQueuedCalls ?? 512;
        this.maxProcessQueuedBytes = options.maxProcessQueuedBytes ?? 16 * 1024 * 1024;
        this.maxStreamsPerConnection = options.maxStreamsPerConnection ?? 16;
        this.maxProcessStreams = options.maxProcessStreams ?? 256;
        this.maxStreamBufferedBytes = options.maxStreamBufferedBytes ?? 1024 * 1024;
        this.streamIdleTimeoutMs = options.streamIdleTimeoutMs ?? 30000;
        for (const [name, value] of [
            ['maxConcurrentCalls', this.maxConcurrentCalls],
            ['maxProcessConcurrentCalls', this.maxProcessConcurrentCalls],
            ['maxQueuedCalls', this.maxQueuedCalls],
            ['maxQueuedBytes', this.maxQueuedBytes],
            ['maxProcessQueuedCalls', this.maxProcessQueuedCalls],
            ['maxProcessQueuedBytes', this.maxProcessQueuedBytes],
            ['maxStreamsPerConnection', this.maxStreamsPerConnection],
            ['maxProcessStreams', this.maxProcessStreams],
            ['maxStreamBufferedBytes', this.maxStreamBufferedBytes],
            ['streamIdleTimeoutMs', this.streamIdleTimeoutMs],
        ] as Array<[string, number]>) {
            if (!Number.isFinite(value) || value < 0) {
                throw new Error(`${name} must be a non-negative finite number.`);
            }
        }
        this.heartbeatInterval = options.heartbeatInterval ?? 0;
        this.taskRegistry = options.taskRegistry;
        this.metrics = options.metrics;
        this.policy = options.policy;
        this.taskPolicy = options.taskPolicy;
        this.policyMode = options.policyMode;
        this.policyTimeoutMs = options.policyTimeoutMs;
        this.afterCallTimeoutMs = options.afterCallTimeoutMs;
        this.maxAuditQueue = options.maxAuditQueue;
        this.logger = options.logger;

        if (options.wss) {
            this.wss = options.wss;
            this.ownsWss = false;
        } else {
            this.wss = new WebSocketServer({
                server: options.server,
                path: options.path ?? '/rpc',
                maxPayload: options.maxPayload,
                perMessageDeflate: options.perMessageDeflate,
                verifyClient: (info: any) => this.verifyHandshake({
                    origin: info.origin,
                    secure: info.secure,
                    req: info.req,
                }),
            });
            this.ownsWss = true;
        }

        this.wss.on('connection', (socket: WebSocket, req: IncomingMessage) => this.onConnection(socket, req));
    }

    private verifyHandshake(info: QrpcWsVerifyInfo): boolean {
        if (!this.isOriginAllowed(info.origin)) {
            return false;
        }
        if (this.verifyClient && !this.verifyClient(info)) {
            return false;
        }
        return true;
    }

    private isOriginAllowed(origin: string | undefined): boolean {
        const allowed = this.allowedOrigins;
        if (!allowed) {
            return true;
        }
        if (typeof allowed === 'function') {
            return allowed(origin);
        }
        if (allowed instanceof RegExp) {
            return typeof origin === 'string' && allowed.test(origin);
        }
        if (allowed.includes('*')) {
            return true;
        }
        return typeof origin === 'string' && allowed.includes(origin);
    }

    public get server(): WebSocketServer {
        return this.wss;
    }

    public getConnections(): QrpcConnection[] {
        return [...this.connections.values()];
    }

    /** Push a call to a single connected client. */
    public call(connectionId: string, method: string, args: any[] = [], additionID?: string): Promise<rpcResponse> {
        const connection = this.connections.get(connectionId);
        if (!connection) {
            return Promise.reject(new Error(`Unknown connection '${connectionId}'.`));
        }
        return connection.call(method, args, additionID);
    }

    /** Push a call to every connected client. Rejected pushes become error responses. */
    public async broadcast(method: string, args: any[] = [], additionID?: string): Promise<rpcResponse[]> {
        const results = await Promise.allSettled(
            [...this.connections.values()].map(connection => connection.call(method, args, additionID)),
        );
        return results.map(result => result.status === 'fulfilled' ? result.value : rpcErrorResponse(result.reason));
    }

    /** Send a one-way notification to a single connected client. */
    public notify(connectionId: string, method: string, args: any[] = [], additionID?: string): Promise<void> {
        const connection = this.connections.get(connectionId);
        if (!connection) {
            return Promise.reject(new Error(`Unknown connection '${connectionId}'.`));
        }
        return connection.notify(method, args, additionID);
    }

    /** Send a one-way notification to every connected client. */
    public async broadcastNotify(method: string, args: any[] = [], additionID?: string): Promise<void> {
        await Promise.allSettled(
            [...this.connections.values()].map(connection => connection.notify(method, args, additionID)),
        );
    }

    public close(callback?: (err?: Error) => void): void {
        for (const connection of this.connections.values()) {
            connection.socket.close();
        }
        if (this.ownsWss) {
            this.wss.close(callback);
        } else {
            callback?.();
        }
    }

    public getStats(): { connections: number; inflight: number; pendingPushes: number; streams: number } {
        let inflight = 0;
        let pendingPushes = 0;
        let streams = 0;
        for (const connection of this.connections.values()) {
            inflight += connection.inflight.size;
            pendingPushes += connection.pendingCount;
            streams += connection.streamCount;
        }
        return {
            connections: this.connections.size,
            inflight,
            pendingPushes,
            streams,
        };
    }

    private emitConnectionGauge(): void {
        emitQrpcMetric(this.metrics, {
            name: QrpcMetricName.CONNECTIONS,
            type: 'gauge',
            value: this.connections.size,
            labels: { transport: 'websocket' },
            timestamp: Date.now(),
        });
    }

    private onConnection(socket: WebSocket, req: IncomingMessage): void {
        if (!this.verifyHandshake({
            origin: req.headers.origin,
            secure: !!(req.socket as any).encrypted,
            req,
        })) {
            try {
                socket.close(1008, 'origin not allowed');
            } catch (closeError) {
                // ignore
            }
            return;
        }

        const connection = new WsConnection(socket, req, this.pushTimeout, this.maxPendingPushes, {
            maxStreams: this.maxStreamsPerConnection,
            maxBufferedBytes: this.maxStreamBufferedBytes,
            idleTimeoutMs: this.streamIdleTimeoutMs,
            acquire: () => {
                if (this.maxProcessStreams > 0 && this.activeStreams >= this.maxProcessStreams) {
                    return false;
                }
                this.activeStreams++;
                return true;
            },
            release: () => {
                this.activeStreams = Math.max(0, this.activeStreams - 1);
            },
            onReject: reason => {
                emitQrpcMetric(this.metrics, {
                    name: QrpcMetricName.STREAM_REJECTED_TOTAL,
                    type: 'counter',
                    value: 1,
                    labels: { transport: 'websocket', reason },
                    timestamp: Date.now(),
                });
                emitQrpcLog(this.logger, 'warn', 'Stream request rejected.', {
                    transport: 'websocket',
                    reason,
                });
            },
        });

        try {
            connection.context = this.createContext?.(socket, req, connection);
        } catch (e) {
            try {
                socket.close(1011, 'context error');
            } catch (closeError) {
                // ignore
            }
            return;
        }

        this.connections.set(connection.id, connection);
        emitQrpcMetric(this.metrics, {
            name: QrpcMetricName.CONNECTIONS_TOTAL,
            type: 'counter',
            value: 1,
            labels: { transport: 'websocket' },
            timestamp: Date.now(),
        });
        this.emitConnectionGauge();

        socket.on('message', (data) => {
            void this.handleMessage(connection, data).catch(() => {
                // handleMessage already turns failures into responses; nothing to do.
            });
        });

        socket.on('error', () => {
            this.connections.delete(connection.id);
            this.removeQueuedForConnection(connection);
            this.emitConnectionGauge();
            connection.rejectAll(new QrpcError({
                code: QrpcErrorCode.CONNECTION_CLOSED,
                message: 'Connection error.',
                origin: 'transport',
            }));
        });

        socket.on('close', () => {
            this.connections.delete(connection.id);
            this.removeQueuedForConnection(connection);
            this.emitConnectionGauge();
            connection.rejectAll(new QrpcError({
                code: QrpcErrorCode.CONNECTION_CLOSED,
                message: 'Connection closed.',
                origin: 'transport',
            }));
        });

        if (this.heartbeatInterval > 0) {
            this.startServerHeartbeat(connection, socket);
        }
    }

    private startServerHeartbeat(connection: WsConnection, socket: WebSocket): void {
        const timer = setInterval(() => {
            if (!connection.alive) {
                try {
                    socket.terminate();
                } catch (e) {
                    // ignore
                }
                clearInterval(timer);
                return;
            }
            connection.alive = false;
            void connection.sendRaw({
                v: QRPC_PROTOCOL_VERSION,
                type: 'ping',
                id: getUniqueID(),
            }).catch(() => undefined);
        }, this.heartbeatInterval);
        if (typeof (timer as any).unref === 'function') {
            (timer as any).unref();
        }
        socket.on('close', () => clearInterval(timer));
    }

    private async handleMessage(connection: WsConnection, data: any): Promise<void> {
        let message: QrpcMessageV2;
        let frameBytes = 0;
        try {
            const bytes = await toUint8Array(data);
            frameBytes = bytes.byteLength;
            message = decodeFrame(bytes) as QrpcMessageV2;
        } catch (e) {
            try {
                connection.socket.close(1002, 'invalid frame');
            } catch (closeError) {
                // ignore
            }
            return;
        }

        if (!isQrpcMessageV2(message)) {
            try {
                connection.socket.close(1002, 'invalid message');
            } catch (closeError) {
                // ignore
            }
            return;
        }

        switch (message.type) {
            case 'result':
                connection.handleResult(message.id, message);
                return;
            case 'call':
                await this.handleCall(connection, message, frameBytes);
                return;
            case 'notify':
                this.handleNotify(connection, message, frameBytes);
                return;
            case 'cancel':
                await this.handleCancel(connection, message);
                return;
            case 'ping':
                await connection.sendRaw({
                    v: QRPC_PROTOCOL_VERSION,
                    type: 'pong',
                    id: message.id,
                });
                return;
            case 'pong':
                connection.alive = true;
                return;
            case 'stream-cancel':
                connection.handleStreamCancel(message.id);
                return;
            default:
                return;
        }
    }

    private canStartOperation(connection: WsConnection): boolean {
        if (this.maxConcurrentCalls > 0
            && connection.inflight.size + connection.notifyInFlight >= this.maxConcurrentCalls) {
            return false;
        }
        if (this.maxProcessConcurrentCalls > 0
            && this.activeOperations >= this.maxProcessConcurrentCalls) {
            return false;
        }
        return true;
    }

    private emitOverloaded(connection: WsConnection, message: { id?: string; method?: string }, kind: 'call' | 'notify', reason: string): void {
        const metricName = kind === 'notify'
            ? QrpcMetricName.NOTIFY_REJECTED_TOTAL
            : QrpcMetricName.OVERLOADED_REJECTED_TOTAL;
        emitQrpcMetric(this.metrics, {
            name: metricName,
            type: 'counter',
            value: 1,
            labels: { transport: 'websocket', kind, reason },
            timestamp: Date.now(),
        });
        emitQrpcLog(this.logger, 'warn', 'Inbound request rejected due to resource limits.', {
            transport: 'websocket',
            connectionId: connection.id,
            requestId: message.id,
            method: message.method,
            kind,
            reason,
        });
    }

    private removeQueuedCall(connection: WsConnection, id: string): boolean {
        const index = this.callQueue.findIndex(item => item.connection === connection && item.message.id === id);
        if (index < 0) {
            return false;
        }
        const [removed] = this.callQueue.splice(index, 1);
        this.queuedCallBytes = Math.max(0, this.queuedCallBytes - removed.bytes);
        const counters = this.queuedByConnection.get(connection);
        if (counters) {
            counters.count = Math.max(0, counters.count - 1);
            counters.bytes = Math.max(0, counters.bytes - removed.bytes);
            if (counters.count === 0) {
                this.queuedByConnection.delete(connection);
            }
        }
        connection.pendingCallIds.delete(id);
        return true;
    }

    private removeQueuedForConnection(connection: WsConnection): void {
        for (let i = this.callQueue.length - 1; i >= 0; i--) {
            if (this.callQueue[i].connection === connection) {
                const [removed] = this.callQueue.splice(i, 1);
                this.queuedCallBytes = Math.max(0, this.queuedCallBytes - removed.bytes);
                connection.pendingCallIds.delete(removed.message.id);
            }
        }
        this.queuedByConnection.delete(connection);
    }

    private dequeueQueuedCall(connection: WsConnection, bytes: number): void {
        this.queuedCallBytes = Math.max(0, this.queuedCallBytes - bytes);
        const counters = this.queuedByConnection.get(connection);
        if (counters) {
            counters.count = Math.max(0, counters.count - 1);
            counters.bytes = Math.max(0, counters.bytes - bytes);
            if (counters.count === 0) {
                this.queuedByConnection.delete(connection);
            }
        }
    }

    private drainCallQueue(): void {
        while (this.callQueue.length > 0) {
            const next = this.callQueue[0];
            if (next.connection.socket.readyState !== WebSocket.OPEN
                || !this.canStartOperation(next.connection)) {
                break;
            }
            this.callQueue.shift();
            this.dequeueQueuedCall(next.connection, next.bytes);
            void this.startCall(next.connection, next.message).catch(() => undefined);
        }
    }

    private async handleCall(
        connection: WsConnection,
        message: QrpcCallMessageV2,
        frameBytes: number = 0,
    ): Promise<void> {
        if (connection.pendingCallIds.has(message.id) || connection.inflight.has(message.id)) {
            await connection.sendResult(message.id, {
                isErr: true,
                error: {
                    code: QrpcErrorCode.DUPLICATE_REQUEST_ID,
                    message: `Duplicate request id '${message.id}'.`,
                    origin: 'remote',
                },
            });
            return;
        }

        if (this.canStartOperation(connection)) {
            connection.pendingCallIds.add(message.id);
            await this.startCall(connection, message);
            return;
        }

        const counters = this.queuedByConnection.get(connection) ?? { count: 0, bytes: 0 };
        const exceedsQueue = (this.maxQueuedCalls > 0 && counters.count >= this.maxQueuedCalls)
            || (this.maxQueuedBytes > 0 && counters.bytes + frameBytes > this.maxQueuedBytes)
            || (this.maxProcessQueuedCalls > 0 && this.callQueue.length >= this.maxProcessQueuedCalls)
            || (this.maxProcessQueuedBytes > 0 && this.queuedCallBytes + frameBytes > this.maxProcessQueuedBytes);
        if (exceedsQueue) {
            this.emitOverloaded(connection, message, 'call', 'queue_full');
            await connection.sendResult(message.id, {
                isErr: true,
                error: {
                    code: QrpcErrorCode.OVERLOADED,
                    message: 'Server is overloaded; call queue is full.',
                    origin: 'remote',
                },
            });
            return;
        }
        counters.count++;
        counters.bytes += frameBytes;
        this.queuedByConnection.set(connection, counters);
        this.callQueue.push({ connection, message, bytes: frameBytes });
        this.queuedCallBytes += frameBytes;
        connection.pendingCallIds.add(message.id);
    }

    private async startCall(connection: WsConnection, message: QrpcCallMessageV2): Promise<void> {
        this.activeOperations++;
        const controller = new AbortController();
        const supportsCancelling = Array.isArray(message.capabilities)
            && message.capabilities.includes(QRPC_CANCEL_CANCELLING_CAPABILITY);
        const entry: QrpcInflightCall = {
            controller,
            supportsCancelling,
            cancelRequested: false,
        };
        connection.inflight.set(message.id, entry);

        const request: rpcRequest = {
            mjRPCClient: '2.0',
            method: message.method,
            args: message.args ?? [],
            additionID: message.service ?? 'default',
            id: message.id,
        };
        const policyInput: QrpcWsPolicyInput = {
            transport: 'websocket',
            socket: connection.socket,
            req: connection.req,
            connection,
            connectionContext: connection.context,
            request,
            kind: 'call',
        };

        try {
            const response = await dispatchCall(this.qrpcServer, request, {
                transport: 'websocket',
                extra: [connection.context, connection, { signal: controller.signal, meta: message.meta }],
                signal: controller.signal,
                taskId: message.meta?.taskId,
                idempotencyKey: message.meta?.idempotencyKey,
                deadline: message.meta?.deadline,
                meta: message.meta,
                taskRegistry: this.taskRegistry,
                metrics: this.metrics,
                policy: this.policy,
                taskPolicy: this.taskPolicy,
                policyMode: this.policyMode,
                policyTimeoutMs: this.policyTimeoutMs,
                afterCallTimeoutMs: this.afterCallTimeoutMs,
                maxAuditQueue: this.maxAuditQueue,
                logger: this.logger,
                kind: 'call',
                policyInput,
            });
            if (entry.cancelRequested) {
                const finalStatus = cancelStatusForResponse(response);
                entry.finalCancelStatus = finalStatus;
                entry.finalResult = response.isErr ? undefined : response.remoteReturned;
                entry.finalError = response.error;
                if (entry.supportsCancelling) {
                    try {
                        await connection.sendRaw({
                            v: QRPC_PROTOCOL_VERSION,
                            type: 'cancel-ack',
                            id: message.id,
                            status: finalStatus,
                            result: entry.finalResult,
                            error: entry.finalError,
                        });
                    } catch (e) {
                        // Socket may already be gone.
                    }
                }
            }
            try {
                await connection.sendResult(message.id, response);
            } catch (e) {
                // Socket may already be gone.
            }
        } finally {
            connection.inflight.delete(message.id);
            connection.pendingCallIds.delete(message.id);
            this.activeOperations = Math.max(0, this.activeOperations - 1);
            this.drainCallQueue();
        }
    }

    private handleNotify(
        connection: WsConnection,
        message: QrpcNotifyMessageV2,
        frameBytes: number = 0,
    ): void {
        if (!this.canStartOperation(connection)) {
            this.emitOverloaded(connection, message, 'notify', 'concurrency_full');
            return;
        }
        connection.notifyInFlight++;
        this.activeOperations++;
        const request: rpcRequest = {
            mjRPCClient: '2.0',
            method: message.method,
            args: message.args ?? [],
            additionID: message.service ?? 'default',
            id: `notify_${getUniqueID()}`,
        };
        const policyInput: QrpcWsPolicyInput = {
            transport: 'websocket',
            socket: connection.socket,
            req: connection.req,
            connection,
            connectionContext: connection.context,
            request,
            kind: 'notify',
        };
        void dispatchCall(this.qrpcServer, request, {
            transport: 'websocket',
            extra: [connection.context, connection, { meta: message.meta, notify: true }],
            meta: message.meta,
            metrics: this.metrics,
            policy: this.policy,
            taskPolicy: this.taskPolicy,
            policyMode: this.policyMode,
            policyTimeoutMs: this.policyTimeoutMs,
            afterCallTimeoutMs: this.afterCallTimeoutMs,
            maxAuditQueue: this.maxAuditQueue,
            logger: this.logger,
            kind: 'notify',
            policyInput,
        }).catch(() => undefined).finally(() => {
            connection.notifyInFlight = Math.max(0, connection.notifyInFlight - 1);
            this.activeOperations = Math.max(0, this.activeOperations - 1);
            this.drainCallQueue();
        });
    }

    private async handleCancel(connection: WsConnection, message: QrpcCancelMessageV2): Promise<void> {
        const entry = connection.inflight.get(message.id);
        if (!entry) {
            if (this.removeQueuedCall(connection, message.id)) {
                await connection.sendRaw({
                    v: QRPC_PROTOCOL_VERSION,
                    type: 'cancel-ack',
                    id: message.id,
                    status: 'cancelled',
                });
                return;
            }
            await connection.sendRaw({
                v: QRPC_PROTOCOL_VERSION,
                type: 'cancel-ack',
                id: message.id,
                status: 'unknown',
            });
            return;
        }
        if (entry.cancelRequested) {
            const status = entry.finalCancelStatus
                ?? (entry.supportsCancelling ? 'cancelling' : 'running');
            await connection.sendRaw({
                v: QRPC_PROTOCOL_VERSION,
                type: 'cancel-ack',
                id: message.id,
                status,
                result: entry.finalCancelStatus === 'completed' ? entry.finalResult : undefined,
                error: entry.finalError,
            });
            return;
        }
        entry.cancelRequested = true;
        if (!entry.controller.signal.aborted) {
            entry.controller.abort();
        }
        await connection.sendRaw({
            v: QRPC_PROTOCOL_VERSION,
            type: 'cancel-ack',
            id: message.id,
            status: entry.supportsCancelling ? 'cancelling' : 'running',
        });
    }
}
