import { qRPCServer, QRPCServerOptions } from './remote';
import { QrpcDispatcher, rpcRequest, rpcResponse } from './interfaces';
import { QrpcErrorCode } from './errors';

const toDispatcher = (service: any, options?: QRPCServerOptions): QrpcDispatcher => {
    if (service && typeof service.parseMethod === 'function' && typeof service.checkRequestType === 'function') {
        return service as QrpcDispatcher;
    }
    return new qRPCServer(service, options);
};

/**
 * Routes requests to different services by `rpcRequest.additionID`. Implements
 * the same {@link QrpcDispatcher} surface as `qRPCServer`, so it can be used
 * anywhere a single server can (HTTP middleware, WebSocket server, ...).
 */
export class QrpcServiceRegistry implements QrpcDispatcher {
    private readonly dispatchers = new Map<string, QrpcDispatcher>();
    private fallback?: QrpcDispatcher;

    /** Register a service (object or existing qRPCServer) for an `additionID`. */
    public register(additionID: string, service: any, options?: QRPCServerOptions): this {
        this.dispatchers.set(additionID, toDispatcher(service, options));
        return this;
    }

    /** Fallback service used when no `additionID` matches. */
    public setDefault(service: any, options?: QRPCServerOptions): this {
        this.fallback = toDispatcher(service, options);
        return this;
    }

    public has(additionID: string): boolean {
        return this.dispatchers.has(additionID);
    }

    private resolve(additionID: string): QrpcDispatcher | undefined {
        return this.dispatchers.get(additionID) ?? this.fallback;
    }

    public checkRequestType(reqData: rpcRequest): boolean {
        const dispatcher = this.resolve(reqData.additionID);
        // Unknown service: defer to parseMethod so the caller receives a
        // structured 404 instead of a generic validation error.
        return dispatcher ? dispatcher.checkRequestType(reqData) : true;
    }

    public parseMethod(reqData: rpcRequest, ...args: any[]): Promise<rpcResponse> {
        const dispatcher = this.resolve(reqData.additionID);
        if (!dispatcher) {
            return Promise.resolve({
                isErr: true,
                error: {
                    code: QrpcErrorCode.SERVICE_NOT_FOUND,
                    message: `No service registered for additionID '${reqData.additionID}'.`,
                    origin: 'remote',
                },
            });
        }
        return dispatcher.parseMethod(reqData, ...args);
    }
}
