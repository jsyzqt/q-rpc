import type { Server as HttpServer, IncomingMessage } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import { qRPCServer } from '../remote';
import { QrpcServerTransport, rpcResponse } from '../interfaces';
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
/**
 * WebSocket endpoint for a {@link qRPCServer}. Reuses method dispatch and the
 * scheme B frame codec, so JSON and binary payloads work in both directions, and
 * the server can push calls to connected clients.
 */
export declare class QrpcWsServer<T> implements QrpcServerTransport<T> {
    private readonly qrpcServer;
    readonly type: "websocket";
    readonly supportsServerPush = true;
    private readonly wss;
    private readonly ownsWss;
    private readonly connections;
    private readonly createContext?;
    private readonly verifyClient?;
    private readonly allowedOrigins?;
    private readonly pushTimeout;
    constructor(qrpcServer: qRPCServer<T>, options?: QrpcWsServerOptions);
    private verifyHandshake;
    private isOriginAllowed;
    get server(): WebSocketServer;
    getConnections(): QrpcConnection[];
    /** Push a call to a single connected client. */
    call(connectionId: string, method: string, args?: any[], additionID?: string): Promise<rpcResponse>;
    /** Push a call to every connected client. Rejected pushes become error responses. */
    broadcast(method: string, args?: any[], additionID?: string): Promise<rpcResponse[]>;
    close(callback?: (err?: Error) => void): void;
    private onConnection;
    private handleMessage;
}
//# sourceMappingURL=wsServer.d.ts.map