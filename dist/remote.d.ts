import { QrpcCallContext, QrpcDispatcher, QrpcResolvedRoute, rpcResponse, rpcRequest } from './interfaces';
export interface QRPCServerOptions {
    /**
     * When provided, requests whose `mjRPCClient` is not in this list are
     * rejected. Omit to accept every client version (backward compatible).
     */
    supportedClientVersions?: string[];
    /**
     * When provided, only these method names can be invoked remotely. Omit to
     * expose every public/instance method (backward compatible). An empty array
     * exposes nothing.
     */
    methods?: string[];
}
/**
 * Returns the transport context (`req`/`res`, WebSocket connection, ...) for the
 * current call. Unlike the legacy `__innerRpcObjects` field this is safe to read
 * after an `await` under concurrent calls (on Node).
 */
export declare const getRpcContext: () => any[] | undefined;
/**
 * Returns the structured context (requestId/service/method/task/signal/meta) for
 * the current call, safe to read across awaits (on Node).
 */
export declare const getRpcCallContext: () => QrpcCallContext | undefined;
/** True when AsyncLocalStorage-backed per-call context storage is available. */
export declare const hasRpcContextStorage: () => boolean;
export declare class qRPCServer<T> implements QrpcDispatcher {
    private readonly registerService;
    private readonly serviceMethods;
    private readonly supportedClientVersions?;
    private checkTypeList;
    constructor(registerService: any, options?: QRPCServerOptions);
    private collectMethods;
    private installContextAccessor;
    regSev(): T;
    /** Resolve the canonical route and method allowlist without executing it. */
    resolveRoute(reqData: rpcRequest): QrpcResolvedRoute;
    validatePolicySupport(): void;
    checkRequestType(reqData: rpcRequest): boolean;
    /**
     * Low-level method execution entry. In protected deployments transports must
     * use dispatchCall/dispatchRequest so validation, route resolution and
     * policy hooks run before this method; direct calls bypass ServerPolicy.
     */
    parseMethod(reqData: rpcRequest, ...args: any): Promise<rpcResponse>;
}
//# sourceMappingURL=remote.d.ts.map