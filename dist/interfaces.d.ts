import type { QrpcErrorInfo } from './errors';
export interface rpcResponse {
    isErr: boolean;
    remoteReturned?: any;
    error?: QrpcErrorInfo;
    /** Present when the call was executed through a task registry. */
    taskId?: string;
}
export interface rpcRequest {
    mjRPCClient: string;
    method: string;
    args: any[];
    additionID: string;
    id: string;
}
export interface rpcLocal {
    isErr: boolean;
    error?: QrpcErrorInfo;
}
export interface rpcCallback {
    isErr: boolean;
    local: rpcLocal;
    remote?: rpcResponse;
    request: rpcRequest;
    data?: any;
    taskId?: string;
}
export interface QrpcChannel {
    send(request: rpcRequest, options?: QrpcSendOptions): Promise<rpcResponse>;
}
export interface QrpcAbortSignalLike {
    readonly aborted: boolean;
    addEventListener(type: 'abort', listener: () => void): void;
    removeEventListener(type: 'abort', listener: () => void): void;
}
/** Per-call options that travel with the request (task/idempotency/deadline/meta). */
export interface QrpcSendOptions {
    taskId?: string;
    idempotencyKey?: string;
    deadline?: number;
    meta?: Record<string, any>;
}
export type QrpcCallKind = 'call' | 'notify';
/** Structured context for the current call, available via getRpcCallContext(). */
export interface QrpcCallContext {
    requestId: string;
    service: string;
    method: string;
    transport: string;
    taskId?: string;
    idempotencyKey?: string;
    deadline?: number;
    signal?: QrpcAbortSignalLike;
    meta?: Record<string, any>;
    user?: any;
    startedAt: number;
    /** Trusted, server-built per-request identity snapshot (when policy is configured). */
    context?: any;
    /** Call vs one-way notification. */
    kind?: QrpcCallKind;
    /** Immutable copy of the request arguments. */
    readonly args?: readonly unknown[];
}
/** Result of resolving a request to its canonical service/method route. */
export interface QrpcResolvedRoute {
    /** Canonical service identity (never an unknown alias in protected mode). */
    readonly service: string;
    readonly method: string;
    readonly found: boolean;
    readonly callable: boolean;
}
/**
 * Common surface implemented by `qRPCServer` and `QrpcServiceRegistry`, so
 * transports can dispatch to either a single service or a multi-service registry.
 */
export interface QrpcDispatcher {
    checkRequestType(reqData: rpcRequest): boolean;
    parseMethod(reqData: rpcRequest, ...args: any[]): Promise<rpcResponse>;
    /**
     * Resolve the canonical route without executing any business method.
     * Required for custom dispatchers in protected mode.
     */
    resolveRoute?(reqData: rpcRequest): QrpcResolvedRoute | Promise<QrpcResolvedRoute>;
    /** Optional recursive check that route resolution is available. */
    validatePolicySupport?(): void;
}
export type QrpcTransportType = 'http' | 'websocket';
/**
 * Message envelope used by bidirectional transports (WebSocket). `call` is sent
 * by whoever initiates the invocation (client request or server push) and
 * `result` is sent back with the matching id. Correlated by `id`.
 */
export interface QrpcCallMessage {
    kind: 'call';
    id: string;
    request: rpcRequest;
}
export interface QrpcResultMessage {
    kind: 'result';
    id: string;
    response: rpcResponse;
}
export type QrpcMessage = QrpcCallMessage | QrpcResultMessage;
export type QrpcPushHandler = (request: rpcRequest) => Promise<rpcResponse>;
/** Fire-and-forget handler for server-initiated notifications. */
export type QrpcNotifyHandler = (request: rpcRequest) => void | Promise<void>;
/**
 * Client side transport. `QrpcChannel` is the minimal contract; the extra members
 * expose lifecycle and server-push capabilities. HTTP transports simply omit the
 * optional members and report `supportsServerPush === false`.
 */
export interface QrpcClientTransport extends QrpcChannel {
    readonly type: QrpcTransportType;
    readonly supportsServerPush: boolean;
    connect?(): Promise<void>;
    close?(): void;
    /** Register the handler invoked when the server pushes a call to this client. */
    onCall?(handler: QrpcPushHandler): void;
    /** Register the handler invoked when the server sends a one-way notification. */
    onNotify?(handler: QrpcNotifyHandler): void;
}
/**
 * Server side transport. HTTP returns middleware to mount on an Express app;
 * WebSocket owns or attaches to a WebSocket server.
 */
export interface QrpcServerTransport<T = any> {
    readonly type: QrpcTransportType;
    readonly supportsServerPush: boolean;
    close(callback?: (err?: Error) => void): void;
}
//# sourceMappingURL=interfaces.d.ts.map