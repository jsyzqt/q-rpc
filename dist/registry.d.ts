import { QRPCServerOptions } from './remote';
import { QrpcDispatcher, QrpcResolvedRoute, rpcRequest, rpcResponse } from './interfaces';
/**
 * Routes requests to different services by `rpcRequest.additionID`. Implements
 * the same {@link QrpcDispatcher} surface as `qRPCServer`, so it can be used
 * anywhere a single server can (HTTP middleware, WebSocket server, ...).
 */
export declare class QrpcServiceRegistry implements QrpcDispatcher {
    private readonly dispatchers;
    private fallback?;
    /** Register a service (object or existing qRPCServer) for an `additionID`. */
    register(additionID: string, service: any, options?: QRPCServerOptions): this;
    /** Fallback service used when no `additionID` matches. */
    setDefault(service: any, options?: QRPCServerOptions): this;
    has(additionID: string): boolean;
    private resolve;
    private resolveTarget;
    resolveRoute(reqData: rpcRequest): QrpcResolvedRoute | Promise<QrpcResolvedRoute>;
    validatePolicySupport(): void;
    checkRequestType(reqData: rpcRequest): boolean;
    parseMethod(reqData: rpcRequest, ...args: any[]): Promise<rpcResponse>;
}
//# sourceMappingURL=registry.d.ts.map