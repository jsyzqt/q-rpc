import type { Server as HttpServer, IncomingMessage } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import { QrpcDispatcher, QrpcMessage, QrpcServerTransport, rpcRequest, rpcResponse } from '../interfaces';
import { QrpcError, QrpcErrorCode } from '../errors';
import { encodeFrame, decodeFrame, toUint8Array } from '../utils/wsFrame';
import { getUniqueID } from '../utils/random-id';
import { dispatchRequest, rpcErrorResponse } from './dispatch';

export interface QrpcWsVerifyInfo {
    origin: string | undefined;
    secure: boolean;
    req: IncomingMessage;
}

export interface QrpcWsServerOptions {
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
    /** Timeout for server-initiated push calls, in ms (0 = disabled). Default 0. */
    pushTimeout?: number;
}

interface PendingPush {
    resolve: (value: rpcResponse) => void;
    reject: (reason?: any) => void;
    timer?: ReturnType<typeof setTimeout>;
}

/**
 * Handle to a connected client. Lets the server push method calls to that client
 * (and await their result).
 */
export interface QrpcConnection {
    readonly id: string;
    readonly socket: WebSocket;
    readonly context: any;
    call(method: string, args?: any[], additionID?: string): Promise<rpcResponse>;
    close(code?: number, reason?: string): void;
}

class WsConnection implements QrpcConnection {
    public readonly id = getUniqueID();
    public context: any;

    private readonly pending = new Map<string, PendingPush>();
    // Serialize sends per connection; awaiting the socket send callback applies
    // backpressure so large payloads / slow clients do not grow memory unbounded.
    private sendChain: Promise<void> = Promise.resolve();

    constructor(public readonly socket: WebSocket, private readonly pushTimeout: number) { }

    public call(method: string, args: any[] = [], additionID: string = 'server'): Promise<rpcResponse> {
        let id = `srv_${getUniqueID()}`;
        while (this.pending.has(id)) {
            id = `srv_${getUniqueID()}`;
        }
        const request: rpcRequest = {
            mjRPCClient: '0.1b',
            method,
            args,
            additionID,
            id,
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

            this.send({ kind: 'call', id, request }).then(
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

    public close(code?: number, reason?: string): void {
        this.socket.close(code, reason);
    }

    public async sendResult(id: string, response: rpcResponse): Promise<void> {
        await this.send({ kind: 'result', id, response });
    }

    public handleResult(id: string, response: rpcResponse): void {
        const entry = this.pending.get(id);
        if (!entry) {
            return;
        }
        this.pending.delete(id);
        if (entry.timer) {
            clearTimeout(entry.timer);
        }
        entry.resolve(response);
    }

    public rejectAll(reason: any): void {
        for (const entry of this.pending.values()) {
            if (entry.timer) {
                clearTimeout(entry.timer);
            }
            entry.reject(reason);
        }
        this.pending.clear();
    }

    private send(message: QrpcMessage): Promise<void> {
        const run = this.sendChain.then(
            () => this.writeEncoded(message),
            () => this.writeEncoded(message),
        );
        this.sendChain = run.then(() => undefined, () => undefined);
        return run;
    }

    private async writeEncoded(message: QrpcMessage): Promise<void> {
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
 * WebSocket endpoint for a {@link qRPCServer}. Reuses method dispatch and the
 * scheme B frame codec, so JSON and binary payloads work in both directions, and
 * the server can push calls to connected clients.
 */
export class QrpcWsServer<T> implements QrpcServerTransport<T> {
    public readonly type = 'websocket' as const;
    public readonly supportsServerPush = true;

    private readonly wss: WebSocketServer;
    private readonly ownsWss: boolean;
    private readonly connections = new Map<string, WsConnection>();
    private readonly createContext?: QrpcWsServerOptions['createContext'];
    private readonly verifyClient?: QrpcWsServerOptions['verifyClient'];
    private readonly allowedOrigins?: QrpcWsServerOptions['allowedOrigins'];
    private readonly pushTimeout: number;

    constructor(private readonly qrpcServer: QrpcDispatcher, options: QrpcWsServerOptions = {}) {
        this.createContext = options.createContext;
        this.verifyClient = options.verifyClient;
        this.allowedOrigins = options.allowedOrigins;
        this.pushTimeout = options.pushTimeout ?? 0;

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

    private onConnection(socket: WebSocket, req: IncomingMessage): void {
        // Fallback check for reused WebSocketServers where `verifyClient` could
        // not be injected during construction.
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

        const connection = new WsConnection(socket, this.pushTimeout);

        try {
            connection.context = this.createContext?.(socket, req, connection);
        } catch (e) {
            // Context creation (e.g. auth) failed: refuse the connection instead
            // of leaving an unhandled exception.
            try {
                socket.close(1011, 'context error');
            } catch (closeError) {
                // ignore
            }
            return;
        }

        this.connections.set(connection.id, connection);

        socket.on('message', (data) => {
            void this.handleMessage(connection, data).catch(() => {
                // handleMessage already turns failures into responses; nothing to do.
            });
        });

        socket.on('error', () => {
            this.connections.delete(connection.id);
            connection.rejectAll(new Error('Connection error.'));
        });

        socket.on('close', () => {
            this.connections.delete(connection.id);
            connection.rejectAll(new Error('Connection closed.'));
        });
    }

    private async handleMessage(connection: WsConnection, data: any): Promise<void> {
        let message: QrpcMessage;
        try {
            const bytes = await toUint8Array(data);
            message = decodeFrame(bytes) as QrpcMessage;
        } catch (e) {
            // Malformed frame: close the connection so the client fails fast
            // (its pending calls are rejected) instead of waiting forever.
            try {
                connection.socket.close(1002, 'invalid frame');
            } catch (closeError) {
                // ignore
            }
            return;
        }
        if (!message || typeof message !== 'object') {
            return;
        }

        if (message.kind === 'result') {
            connection.handleResult(message.id, message.response);
            return;
        }

        if (message.kind === 'call') {
            const response = await dispatchRequest(
                this.qrpcServer,
                message.request,
                connection.context,
                connection,
            );
            try {
                await connection.sendResult(message.id, response);
            } catch (e) {
                // The socket is probably gone; drop the response.
            }
        }
    }
}
