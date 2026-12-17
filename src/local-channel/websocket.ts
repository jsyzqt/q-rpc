import { QrpcClientTransport, QrpcNotifyHandler, QrpcPushHandler, QrpcSendOptions, rpcRequest, rpcResponse } from '../interfaces';
import { QrpcError, QrpcErrorCode, QrpcErrorInfo } from '../errors';
import { encodeFrame, decodeFrame, WsBinaryType } from '../utils/wsFrame';
import { serializationError } from '../utils/serializationError';
import { getUniqueID } from '../utils/random-id';
import {
    QRPC_PROTOCOL_VERSION,
    isQrpcMessageV2,
    QrpcMessageV2,
    QrpcCallMessageV2,
    QrpcResultMessageV2,
    QrpcNotifyMessageV2,
    QrpcCancelMessageV2,
    QrpcCancelAckMessageV2,
    QRPC_CANCEL_CANCELLING_CAPABILITY,
    QrpcPingMessageV2,
    QrpcPongMessageV2,
    QrpcStreamDataMessageV2,
    QrpcStreamEndMessageV2,
    QrpcStreamOpenMessageV2,
    QrpcCallMeta,
} from '../wsProtocol';

const WS_OPEN = 1;
const WS_HIGH_WATER_MARK = 1024 * 1024; // 1 MiB soft limit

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
    onmessage: ((event: { data: any }) => void) | null;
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

interface PendingCall {
    resolve: (value: rpcResponse) => void;
    reject: (reason?: any) => void;
    timer?: ReturnType<typeof setTimeout>;
}

interface CancelWaiter {
    promise: Promise<QrpcCancelAckMessageV2>;
    resolve: (value: QrpcCancelAckMessageV2) => void;
    reject: (reason?: any) => void;
    timer?: ReturnType<typeof setTimeout>;
}

interface ClientStreamState {
    stream: QrpcClientStream;
    dataHandler?: (data: any, seq: number) => void;
    endHandler?: (error?: QrpcErrorInfo) => void;
    pendingData: Array<{ data: any; seq: number }>;
    ended: boolean;
    endError?: QrpcErrorInfo;
}

const delay = (ms: number) => new Promise<void>(resolve => {
    const timer = setTimeout(resolve, ms);
    if (typeof (timer as any).unref === 'function') {
        (timer as any).unref();
    }
});

/**
 * WebSocket transport channel using protocol v2.
 *
 * All calls are multiplexed over a single socket and correlated by id. The
 * channel supports server push (call), notify, cancel, heartbeat/ping-pong and
 * server-to-client streams.
 */
export class WebSocketChannel implements QrpcClientTransport {
    public readonly type = 'websocket' as const;
    public readonly supportsServerPush = true;

    private socket?: WebSocketLike;
    private connecting?: Promise<void>;
    private readonly pending = new Map<string, PendingCall>();
    private readonly cancelWaiters = new Map<string, CancelWaiter>();
    private readonly streams = new Map<string, ClientStreamState>();
    private sendChain: Promise<void> = Promise.resolve();
    private closedByUser = false;
    private reconnectAttempts = 0;
    private pushHandler?: QrpcPushHandler;
    private notifyHandler?: QrpcNotifyHandler;
    private streamHandler?: (stream: QrpcClientStream) => void;

    private heartbeatTimer?: ReturnType<typeof setInterval>;
    private heartbeatTimeoutTimer?: ReturnType<typeof setTimeout>;
    private pingId?: string;

    private autoReconnect: boolean;
    private readonly reconnectInterval: number;
    private readonly maxReconnectInterval: number;
    private readonly maxReconnectAttempts: number;
    private readonly requestTimeout: number;
    private readonly binaryType: WsBinaryType;
    private readonly maxPending: number;
    private readonly maxBufferedBytes: number;
    private readonly heartbeatInterval: number;
    private readonly heartbeatTimeout: number;
    private readonly protocols?: string | string[];
    private readonly socketFactory: (url: string, protocols?: string | string[]) => WebSocketLike;
    private readonly callbacks: Pick<WebSocketChannelOptions, 'onOpen' | 'onClose' | 'onError'>;

    constructor(private readonly url: string, options: WebSocketChannelOptions = {}) {
        this.autoReconnect = options.autoReconnect ?? false;
        this.reconnectInterval = options.reconnectInterval ?? 1000;
        this.maxReconnectInterval = options.maxReconnectInterval ?? 30000;
        this.maxReconnectAttempts = options.maxReconnectAttempts ?? Infinity;
        this.requestTimeout = options.requestTimeout ?? 30000;
        this.binaryType = options.binaryType ?? 'blob';
        this.maxPending = options.maxPending ?? 1024;
        this.maxBufferedBytes = options.maxBufferedBytes ?? 32 * 1024 * 1024;
        this.heartbeatInterval = options.heartbeatInterval ?? 15000;
        this.heartbeatTimeout = options.heartbeatTimeout ?? 5000;
        this.protocols = options.protocols;
        this.callbacks = { onOpen: options.onOpen, onClose: options.onClose, onError: options.onError };

        if (options.createSocket) {
            this.socketFactory = options.createSocket;
        } else {
            const Ctor = options.WebSocket ?? (typeof WebSocket !== 'undefined' ? (WebSocket as any) : undefined);
            if (!Ctor) {
                throw new Error('WebSocketChannel requires a WebSocket implementation. In Node, pass options.WebSocket (e.g. from the "ws" package) or options.createSocket.');
            }
            this.socketFactory = (u, p) => new Ctor(u, p);
        }
    }

    public setAutoReconnect(enabled: boolean): void {
        this.autoReconnect = enabled;
    }

    public getAutoReconnect(): boolean {
        return this.autoReconnect;
    }

    public onCall(handler: QrpcPushHandler): void {
        this.pushHandler = handler;
    }

    /** Register a handler for server-initiated one-way notifications. */
    public onNotify(handler: QrpcNotifyHandler): void {
        this.notifyHandler = handler;
    }

    /** Register a handler for server-initiated streams. */
    public onStream(handler: (stream: QrpcClientStream) => void): void {
        this.streamHandler = handler;
    }

    public connect(): Promise<void> {
        this.closedByUser = false;
        return this.ensureOpen();
    }

    public async send(req: rpcRequest, options?: QrpcSendOptions): Promise<rpcResponse> {
        const meta: QrpcCallMeta = { ...(options?.meta ?? {}) };
        if (this.requestTimeout > 0) {
            meta.timeout = this.requestTimeout;
        }
        if (options?.taskId !== undefined) {
            meta.taskId = options.taskId;
        }
        if (options?.idempotencyKey !== undefined) {
            meta.idempotencyKey = options.idempotencyKey;
        }
        if (options?.deadline !== undefined) {
            meta.deadline = options.deadline;
        }

        const message: QrpcCallMessageV2 = {
            v: QRPC_PROTOCOL_VERSION,
            type: 'call',
            id: req.id,
            service: req.additionID,
            method: req.method,
            args: req.args,
            meta: Object.keys(meta).length > 0 ? meta : undefined,
            capabilities: [QRPC_CANCEL_CANCELLING_CAPABILITY],
        };
        const frame = await encodeFrame(message);

        return new Promise<rpcResponse>((resolve, reject) => {
            const call: PendingCall = { resolve, reject };

            if (this.pending.has(req.id)) {
                reject(new QrpcError({
                    code: QrpcErrorCode.DUPLICATE_REQUEST_ID,
                    message: `Duplicate RPC id '${req.id}'.`,
                    origin: 'local',
                }));
                return;
            }
            if (this.pending.size >= this.maxPending) {
                reject(new QrpcError({
                    code: QrpcErrorCode.OVERLOADED,
                    message: `Too many in-flight calls (${this.pending.size}).`,
                    origin: 'local',
                }));
                return;
            }
            if (this.socket && (this.socket.bufferedAmount ?? 0) > this.maxBufferedBytes) {
                reject(new QrpcError({
                    code: QrpcErrorCode.OVERLOADED,
                    message: 'WebSocket send buffer is full.',
                    origin: 'transport',
                }));
                return;
            }

            if (this.requestTimeout > 0) {
                call.timer = setTimeout(() => {
                    if (this.pending.get(req.id) === call) {
                        this.pending.delete(req.id);
                        reject(new QrpcError({
                            code: QrpcErrorCode.TIMEOUT,
                            message: `WebSocket RPC timeout after ${this.requestTimeout}ms.`,
                            origin: 'transport',
                        }));
                    }
                }, this.requestTimeout);
            }
            this.pending.set(req.id, call);

            this.ensureOpen()
                .then(() => this.enqueueSend(async () => {
                    if (this.pending.get(req.id) !== call) {
                        return;
                    }
                    await this.waitForCapacity();
                    if (this.pending.get(req.id) !== call) {
                        return;
                    }
                    this.socket!.send(frame);
                }))
                .catch(e => {
                    if (this.pending.get(req.id) === call) {
                        this.pending.delete(req.id);
                        if (call.timer) {
                            clearTimeout(call.timer);
                        }
                        reject(e);
                    }
                });
        });
    }

    /** Fire-and-forget notification (no result expected). */
    public async notify(method: string, args: any[] = [], additionID: string = 'default'): Promise<void> {
        const message: QrpcNotifyMessageV2 = {
            v: QRPC_PROTOCOL_VERSION,
            type: 'notify',
            service: additionID,
            method,
            args,
        };
        await this.sendRaw(message);
    }

    /** Request cooperative cancellation and await the final server ack. */
    public async cancel(id: string, reason?: string): Promise<QrpcCancelAckMessageV2> {
        const existingWaiter = this.cancelWaiters.get(id);
        if (existingWaiter) {
            return existingWaiter.promise;
        }
        await this.ensureOpen();
        const message: QrpcCancelMessageV2 = {
            v: QRPC_PROTOCOL_VERSION,
            type: 'cancel',
            id,
            reason,
        };
        const frame = await encodeFrame(message);

        let resolveWaiter!: (value: QrpcCancelAckMessageV2) => void;
        let rejectWaiter!: (reason?: any) => void;
        const waiter = new Promise<QrpcCancelAckMessageV2>((resolve, reject) => {
            resolveWaiter = resolve;
            rejectWaiter = reject;
        });
        const timeout = this.requestTimeout > 0 ? this.requestTimeout : 30000;
        const entry: CancelWaiter = {
            promise: waiter,
            resolve: resolveWaiter,
            reject: rejectWaiter,
        };
        entry.timer = setTimeout(() => {
            if (this.cancelWaiters.get(id) === entry) {
                this.cancelWaiters.delete(id);
            }
            entry.reject(new QrpcError({
                code: QrpcErrorCode.TIMEOUT,
                message: `Cancel ack timeout after ${timeout}ms.`,
                origin: 'transport',
            }));
        }, timeout);
        this.cancelWaiters.set(id, entry);

        try {
            await this.enqueueSend(async () => {
                await this.waitForCapacity();
                this.socket!.send(frame);
            });
        } catch (e) {
            if (this.cancelWaiters.get(id) === entry) {
                if (entry.timer) {
                    clearTimeout(entry.timer);
                }
                this.cancelWaiters.delete(id);
            }
            entry.reject(e);
        }

        const ack = await waiter;
        const call = this.pending.get(id);
        if (call && (ack.status === 'cancelled' || ack.status === 'unknown')) {
            this.pending.delete(id);
            if (call.timer) {
                clearTimeout(call.timer);
            }
            call.reject(new QrpcError({
                code: QrpcErrorCode.CANCELLED,
                message: `Call '${id}' cancelled.`,
                origin: 'local',
            }));
        }
        return ack;
    }

    public getStats(): { connected: boolean; pending: number; bufferedAmount: number; reconnectAttempts: number } {
        return {
            connected: !!this.socket && this.socket.readyState === WS_OPEN,
            pending: this.pending.size,
            bufferedAmount: this.socket?.bufferedAmount ?? 0,
            reconnectAttempts: this.reconnectAttempts,
        };
    }

    public close(code?: number, reason?: string): void {
        this.closedByUser = true;
        this.connecting = undefined;
        this.stopHeartbeat();
        if (this.socket) {
            this.socket.close(code, reason);
        }
        this.rejectAll(new QrpcError({
            code: QrpcErrorCode.CONNECTION_CLOSED,
            message: 'WebSocket channel closed.',
            origin: 'local',
        }));
    }

    private enqueueSend(task: () => Promise<void>): Promise<void> {
        const run = this.sendChain.then(task, task);
        this.sendChain = run.then(() => undefined, () => undefined);
        return run;
    }

    private async waitForCapacity(): Promise<void> {
        while (this.socket && (this.socket.bufferedAmount ?? 0) > WS_HIGH_WATER_MARK) {
            if (this.socket.readyState !== WS_OPEN) {
                throw new QrpcError({
                    code: QrpcErrorCode.CONNECTION_CLOSED,
                    message: 'WebSocket connection closed.',
                    origin: 'transport',
                });
            }
            await delay(5);
        }
    }

    private async sendRaw(message: QrpcMessageV2): Promise<void> {
        const frame = await encodeFrame(message);
        await this.enqueueSend(async () => {
            if (!this.socket || this.socket.readyState !== WS_OPEN) {
                throw new QrpcError({
                    code: QrpcErrorCode.CONNECTION_CLOSED,
                    message: 'WebSocket connection closed.',
                    origin: 'transport',
                });
            }
            await this.waitForCapacity();
            if (this.socket && this.socket.readyState === WS_OPEN) {
                this.socket.send(frame);
            }
        });
    }

    private ensureOpen(): Promise<void> {
        if (this.socket && this.socket.readyState === WS_OPEN) {
            return Promise.resolve();
        }
        if (this.connecting) {
            return this.connecting;
        }
        this.connecting = this.connectWithRetry();
        return this.connecting;
    }

    private backoffDelay(): number {
        const exponent = Math.max(0, this.reconnectAttempts - 1);
        const base = Math.min(this.reconnectInterval * Math.pow(2, exponent), this.maxReconnectInterval);
        const jitter = 1 + (Math.random() * 0.4 - 0.2); // +/- 20%
        return Math.max(0, Math.round(base * jitter));
    }

    private async connectWithRetry(): Promise<void> {
        try {
            while (!this.closedByUser) {
                try {
                    await this.openOnce();
                    this.reconnectAttempts = 0;
                    return;
                } catch (e) {
                    if (!this.autoReconnect || this.reconnectAttempts >= this.maxReconnectAttempts) {
                        throw e;
                    }
                    this.reconnectAttempts++;
                    await delay(this.backoffDelay());
                }
            }
            throw new QrpcError({
                code: QrpcErrorCode.CONNECTION_CLOSED,
                message: 'WebSocket channel closed.',
                origin: 'transport',
            });
        } finally {
            this.connecting = undefined;
        }
    }

    private openOnce(): Promise<void> {
        return new Promise<void>((resolve, reject) => {
            let settled = false;
            const socket = this.socketFactory(this.url, this.protocols);
            this.socket = socket;

            try {
                socket.binaryType = 'arraybuffer';
            } catch (e) {
                // Ignore implementations that do not allow setting binaryType.
            }

            socket.onopen = () => {
                settled = true;
                this.startHeartbeat();
                this.callbacks.onOpen?.();
                resolve();
            };

            socket.onmessage = (event) => this.handleMessage(event?.data);

            socket.onerror = (event) => {
                this.callbacks.onError?.(event);
                if (!settled) {
                    settled = true;
                    reject(new QrpcError({
                        code: QrpcErrorCode.CONNECTION_FAILED,
                        message: `WebSocket connection error: ${this.url}`,
                        origin: 'transport',
                    }));
                }
            };

            socket.onclose = (event) => {
                const isCurrent = this.socket === socket;
                if (isCurrent) {
                    this.socket = undefined;
                }
                this.callbacks.onClose?.(event);
                if (!settled) {
                    settled = true;
                    reject(new QrpcError({
                        code: QrpcErrorCode.CONNECTION_CLOSED,
                        message: `WebSocket connection closed before opening: ${this.url}`,
                        origin: 'transport',
                    }));
                    return;
                }
                if (isCurrent) {
                    this.handleClose();
                }
            };
        });
    }

    private handleMessage(data: any): void {
        let message: QrpcMessageV2;
        try {
            message = decodeFrame(data, this.binaryType) as QrpcMessageV2;
        } catch (e) {
            try {
                this.socket?.close(1002, 'invalid frame');
            } catch (closeError) {
                // ignore
            }
            return;
        }

        if (!isQrpcMessageV2(message)) {
            try {
                this.socket?.close(1002, 'invalid message');
            } catch (closeError) {
                // ignore
            }
            return;
        }

        switch (message.type) {
            case 'result': {
                const call = this.pending.get(message.id);
                if (!call) {
                    return;
                }
                this.pending.delete(message.id);
                if (call.timer) {
                    clearTimeout(call.timer);
                }
                call.resolve(this.toRpcResponse(message));
                return;
            }
            case 'call': {
                const request: rpcRequest = {
                    mjRPCClient: '2.0',
                    method: message.method,
                    args: message.args ?? [],
                    additionID: message.service ?? 'default',
                    id: message.id,
                };
                void this.handleIncomingCall(message.id, request);
                return;
            }
            case 'notify': {
                const request: rpcRequest = {
                    mjRPCClient: '2.0',
                    method: message.method,
                    args: message.args ?? [],
                    additionID: message.service ?? 'default',
                    id: `notify_${getUniqueID()}`,
                };
                void this.handleIncomingNotify(request);
                return;
            }
            case 'ping': {
                void this.sendRaw({
                    v: QRPC_PROTOCOL_VERSION,
                    type: 'pong',
                    id: message.id,
                }).catch(() => undefined);
                return;
            }
            case 'pong': {
                this.handlePong(message.id);
                return;
            }
            case 'cancel-ack': {
                if (message.status === 'cancelling') {
                    // Intermediate state: wait for the final cancel-ack.
                    return;
                }
                if (message.status === 'cancelled' || message.status === 'unknown') {
                    const call = this.pending.get(message.id);
                    if (call) {
                        this.pending.delete(message.id);
                        if (call.timer) {
                            clearTimeout(call.timer);
                        }
                        call.reject(new QrpcError({
                            code: QrpcErrorCode.CANCELLED,
                            message: `Call '${message.id}' cancelled.`,
                            origin: 'local',
                        }));
                    }
                }
                const entry = this.cancelWaiters.get(message.id);
                if (entry) {
                    if (entry.timer) {
                        clearTimeout(entry.timer);
                    }
                    this.cancelWaiters.delete(message.id);
                    entry.resolve(message);
                }
                return;
            }
            case 'stream-open': {
                this.handleStreamOpen(message);
                return;
            }
            case 'stream-data': {
                this.handleStreamData(message);
                return;
            }
            case 'stream-end': {
                this.handleStreamEnd(message);
                return;
            }
            case 'stream-cancel': {
                const state = this.streams.get(message.id);
                if (state) {
                    state.ended = true;
                    state.endError = {
                        code: QrpcErrorCode.CONNECTION_CLOSED,
                        message: 'Stream cancelled by server.',
                        origin: 'remote',
                    };
                    state.endHandler?.(state.endError);
                    this.streams.delete(message.id);
                }
                return;
            }
            default:
                return;
        }
    }

    private toRpcResponse(message: QrpcResultMessageV2): rpcResponse {
        if (message.error) {
            return { isErr: true, error: message.error };
        }
        return { isErr: false, remoteReturned: message.result };
    }

    private async handleIncomingCall(id: string, request: rpcRequest): Promise<void> {
        let result: QrpcResultMessageV2;

        if (!this.pushHandler) {
            result = {
                v: QRPC_PROTOCOL_VERSION,
                type: 'result',
                id,
                error: {
                    code: QrpcErrorCode.METHOD_NOT_FOUND,
                    message: 'No server-push handler registered on this client.',
                    origin: 'remote',
                },
            };
        } else {
            try {
                const response = await this.pushHandler(request);
                result = response.isErr
                    ? {
                        v: QRPC_PROTOCOL_VERSION,
                        type: 'result',
                        id,
                        error: response.error ?? {
                            code: QrpcErrorCode.INTERNAL_ERROR,
                            message: 'Server push failed.',
                            origin: 'remote',
                        },
                    }
                    : {
                        v: QRPC_PROTOCOL_VERSION,
                        type: 'result',
                        id,
                        result: response.remoteReturned,
                    };
            } catch (e) {
                result = {
                    v: QRPC_PROTOCOL_VERSION,
                    type: 'result',
                    id,
                    error: e instanceof QrpcError
                        ? { ...e.toInfo(), origin: 'remote' }
                        : {
                            code: QrpcErrorCode.INTERNAL_ERROR,
                            message: 'Error occours in server-push handler.',
                            origin: 'remote',
                            data: serializationError(e),
                        },
                };
            }
        }

        try {
            await this.sendRaw(result);
        } catch (e) {
            // Socket gone; drop the result.
        }
    }

    private async handleIncomingNotify(request: rpcRequest): Promise<void> {
        if (!this.notifyHandler) {
            return;
        }
        try {
            await this.notifyHandler(request);
        } catch (e) {
            // One-way notification: there is no result to return.
        }
    }

    private handleStreamOpen(message: QrpcStreamOpenMessageV2): void {
        const state: ClientStreamState = {
            stream: undefined as any,
            pendingData: [],
            ended: false,
        };

        const stream: QrpcClientStream = {
            id: message.id,
            meta: message.meta,
            onData: handler => {
                state.dataHandler = handler;
                for (const item of state.pendingData) {
                    handler(item.data, item.seq);
                }
                state.pendingData = [];
            },
            onEnd: handler => {
                state.endHandler = handler;
                if (state.ended) {
                    handler(state.endError);
                }
            },
            cancel: () => {
                void this.sendRaw({
                    v: QRPC_PROTOCOL_VERSION,
                    type: 'stream-cancel',
                    id: message.id,
                }).catch(() => undefined);
            },
        };

        state.stream = stream;
        this.streams.set(message.id, state);

        if (this.streamHandler) {
            this.streamHandler(stream);
        } else {
            stream.cancel();
        }
    }

    private handleStreamData(message: QrpcStreamDataMessageV2): void {
        const state = this.streams.get(message.id);
        if (!state) {
            return;
        }
        if (state.dataHandler) {
            state.dataHandler(message.data, message.seq);
        } else {
            state.pendingData.push({ data: message.data, seq: message.seq });
        }
    }

    private handleStreamEnd(message: QrpcStreamEndMessageV2): void {
        const state = this.streams.get(message.id);
        if (!state) {
            return;
        }
        state.ended = true;
        state.endError = message.error;
        state.endHandler?.(message.error);
        this.streams.delete(message.id);
    }

    private startHeartbeat(): void {
        this.stopHeartbeat();
        if (this.heartbeatInterval <= 0) {
            return;
        }

        this.heartbeatTimer = setInterval(() => {
            if (this.pingId !== undefined) {
                return;
            }
            this.pingId = getUniqueID();
            void this.sendRaw({
                v: QRPC_PROTOCOL_VERSION,
                type: 'ping',
                id: this.pingId,
            } satisfies QrpcPingMessageV2).catch(() => undefined);

            this.heartbeatTimeoutTimer = setTimeout(() => {
                this.pingId = undefined;
                try {
                    this.socket?.close(4000, 'heartbeat timeout');
                } catch (e) {
                    // ignore
                }
            }, this.heartbeatTimeout);
        }, this.heartbeatInterval);

        if (typeof (this.heartbeatTimer as any).unref === 'function') {
            (this.heartbeatTimer as any).unref();
        }
    }

    private stopHeartbeat(): void {
        if (this.heartbeatTimer) {
            clearInterval(this.heartbeatTimer);
            this.heartbeatTimer = undefined;
        }
        if (this.heartbeatTimeoutTimer) {
            clearTimeout(this.heartbeatTimeoutTimer);
            this.heartbeatTimeoutTimer = undefined;
        }
        this.pingId = undefined;
    }

    private handlePong(id?: string): void {
        if (id !== undefined && this.pingId !== undefined && id !== this.pingId) {
            return;
        }
        this.pingId = undefined;
        if (this.heartbeatTimeoutTimer) {
            clearTimeout(this.heartbeatTimeoutTimer);
            this.heartbeatTimeoutTimer = undefined;
        }
    }

    private handleClose(): void {
        this.stopHeartbeat();
        this.rejectAll(new QrpcError({
            code: QrpcErrorCode.CONNECTION_CLOSED,
            message: 'WebSocket connection closed.',
            origin: 'transport',
        }));
        if (this.autoReconnect && !this.closedByUser) {
            this.connecting = this.connectWithRetry().catch(() => undefined);
        }
    }

    private rejectAll(reason: any): void {
        for (const call of this.pending.values()) {
            if (call.timer) {
                clearTimeout(call.timer);
            }
            call.reject(reason);
        }
        this.pending.clear();

        for (const waiter of this.cancelWaiters.values()) {
            if (waiter.timer) {
                clearTimeout(waiter.timer);
            }
            waiter.reject(reason);
        }
        this.cancelWaiters.clear();
    }
}
