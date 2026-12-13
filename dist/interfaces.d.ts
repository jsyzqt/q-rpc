export interface rpcResponse {
    isErr: boolean;
    errCode?: number;
    errMsg?: string;
    remoteReturned?: any;
    remoteThrowed?: string;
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
    errCode?: number;
    errMsg?: string;
}
export interface rpcCallback {
    isErr: boolean;
    local: rpcLocal;
    remote?: rpcResponse;
    request: rpcRequest;
    data?: any;
}
export interface QrpcChannel {
    send(request: rpcRequest): Promise<rpcResponse>;
}
/**
 * Common surface implemented by `qRPCServer` and `QrpcServiceRegistry`, so
 * transports can dispatch to either a single service or a multi-service registry.
 */
export interface QrpcDispatcher {
    checkRequestType(reqData: rpcRequest): boolean;
    parseMethod(reqData: rpcRequest, ...args: any[]): Promise<rpcResponse>;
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