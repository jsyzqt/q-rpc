import { QrpcClientTransport, QrpcMessage, QrpcPushHandler, rpcRequest, rpcResponse } from '../interfaces';
import { QrpcError, QrpcErrorCode } from '../errors';
import { encodeFrame, decodeFrame, WsBinaryType } from '../utils/wsFrame';
import { serializationError } from '../utils/serializationError';

const WS_OPEN = 1;
const WS_HIGH_WATER_MARK = 1024 * 1024; // 1 MiB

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

interface PendingCall {
    resolve: (value: rpcResponse) => void;
    reject: (reason?: any) => void;
    timer?: ReturnType<typeof setTimeout>;
}

const delay = (ms: number) => new Promise<void>(resolve => {
    const timer = setTimeout(resolve, ms);
    if (typeof (timer as any).unref === 'function') {
        (timer as any).unref();
    }
});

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
export class WebSocketChannel implements QrpcClientTransport {
    public readonly type = 'websocket' as const;
    public readonly supportsServerPush = true;

    private socket?: WebSocketLike;
    private connecting?: Promise<void>;
    private readonly pending = new Map<string, PendingCall>();
    private sendChain: Promise<void> = Promise.resolve();
    private closedByUser = false;
    private reconnectAttempts = 0;
    private pushHandler?: QrpcPushHandler;

    private autoReconnect: boolean;
    private readonly reconnectInterval: number;
    private readonly maxReconnectAttempts: number;
    private readonly requestTimeout: number;
    private readonly binaryType: WsBinaryType;
    private readonly protocols?: string | string[];
    private readonly socketFactory: (url: string, protocols?: string | string[]) => WebSocketLike;
    private readonly callbacks: Pick<WebSocketChannelOptions, 'onOpen' | 'onClose' | 'onError'>;

    constructor(private readonly url: string, options: WebSocketChannelOptions = {}) {
        this.autoReconnect = options.autoReconnect ?? false;
        this.reconnectInterval = options.reconnectInterval ?? 1000;
        this.maxReconnectAttempts = options.maxReconnectAttempts ?? Infinity;
        this.requestTimeout = options.requestTimeout ?? 30000;
        this.binaryType = options.binaryType ?? 'blob';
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

    /**
     * Register the handler for server-initiated calls (push). The handler runs
     * locally and its return value is sent back to the server.
     */
    public onCall(handler: QrpcPushHandler): void {
        this.pushHandler = handler;
    }

    public connect(): Promise<void> {
        this.closedByUser = false;
        return this.ensureOpen();
    }

    public async send(req: rpcRequest): Promise<rpcResponse> {
        const message: QrpcMessage = { kind: 'call', id: req.id, request: req };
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

            // The timeout above also covers connecting/reconnecting, so a stuck
            // connection can never leave the caller waiting forever.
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

    public close(code?: number, reason?: string): void {
        this.closedByUser = true;
        this.connecting = undefined;
        if (this.socket) {
            this.socket.close(code, reason);
        }
        this.rejectAll(new QrpcError({
            code: QrpcErrorCode.CONNECTION_CLOSED,
            message: 'WebSocket channel closed.',
            origin: 'local',
        }));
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
                    await delay(this.reconnectInterval);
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
                // Ignore close events from sockets that a reconnect already
                // replaced; otherwise they would reject the new connection's
                // in-flight calls and trigger a redundant reconnect.
                if (isCurrent) {
                    this.handleClose();
                }
            };
        });
    }

    private handleMessage(data: any): void {
        let message: QrpcMessage;
        try {
            message = decodeFrame(data, this.binaryType) as QrpcMessage;
        } catch (e) {
            // Protocol corruption: fail fast so pending calls are rejected instead
            // of hanging until the request timeout.
            try {
                this.socket?.close(1002, 'invalid frame');
            } catch (closeError) {
                // ignore
            }
            return;
        }
        if (!message || typeof message !== 'object') {
            return;
        }

        if (message.kind === 'result') {
            const call = this.pending.get(message.id);
            if (!call) {
                return;
            }
            this.pending.delete(message.id);
            if (call.timer) {
                clearTimeout(call.timer);
            }
            call.resolve(message.response);
            return;
        }

        if (message.kind === 'call') {
            void this.handleIncomingCall(message.id, message.request);
        }
    }

    private async handleIncomingCall(id: string, request: rpcRequest): Promise<void> {
        let response: rpcResponse;
        if (!this.pushHandler) {
            response = {
                isErr: true,
                error: {
                    code: QrpcErrorCode.METHOD_NOT_FOUND,
                    message: 'No server-push handler registered on this client.',
                    origin: 'remote',
                },
            };
        } else {
            try {
                response = await this.pushHandler(request);
            } catch (e) {
                if (e instanceof QrpcError) {
                    response = { isErr: true, error: { ...e.toInfo(), origin: 'remote' } };
                } else {
                    response = {
                        isErr: true,
                        error: {
                            code: QrpcErrorCode.INTERNAL_ERROR,
                            message: 'Error occours in server-push handler.',
                            origin: 'remote',
                            data: serializationError(e),
                        },
                    };
                }
            }
        }

        try {
            const frame = await encodeFrame({ kind: 'result', id, response } as QrpcMessage);
            await this.enqueueSend(async () => {
                if (!this.socket || this.socket.readyState !== WS_OPEN) {
                    return;
                }
                await this.waitForCapacity();
                if (this.socket && this.socket.readyState === WS_OPEN) {
                    this.socket.send(frame);
                }
            });
        } catch (e) {
            // Socket gone; drop the result.
        }
    }

    private handleClose(): void {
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
    }
}
