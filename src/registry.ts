import { qRPCServer, QRPCServerOptions } from './remote';
import { QrpcDispatcher, QrpcResolvedRoute, rpcRequest, rpcResponse } from './interfaces';
import { QrpcErrorCode } from './errors';

const DEFAULT_SERVICE_NAME = 'default';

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

    private resolveTarget(additionID: string): { dispatcher: QrpcDispatcher; service: string } | undefined {
        const explicit = this.dispatchers.get(additionID);
        if (explicit) {
            return { dispatcher: explicit, service: additionID };
        }
        if (this.fallback) {
            return { dispatcher: this.fallback, service: DEFAULT_SERVICE_NAME };
        }
        return undefined;
    }

    public resolveRoute(reqData: rpcRequest): QrpcResolvedRoute | Promise<QrpcResolvedRoute> {
        const target = this.resolveTarget(reqData.additionID);
        if (!target) {
            return {
                service: reqData.additionID,
                method: reqData.method,
                found: false,
                callable: false,
            };
        }
        const resolver = target.dispatcher.resolveRoute;
        if (!resolver) {
            // Legacy custom dispatchers remain compatible when no policy is
            // configured; protected mode rejects them in validatePolicySupport().
            return {
                service: target.service,
                method: reqData.method,
                found: true,
                callable: true,
            };
        }
        const mapResult = (resolved: QrpcResolvedRoute): QrpcResolvedRoute => ({
            service: target.service,
            method: resolved.method,
            found: resolved.found,
            callable: resolved.callable,
        });
        const result = resolver.call(target.dispatcher, reqData);
        if (result && typeof (result as any).then === 'function') {
            return Promise.resolve(result).then(mapResult);
        }
        return mapResult(result as QrpcResolvedRoute);
    }

    public validatePolicySupport(): void {
        const seen = new Set<QrpcDispatcher>();
        const check = (dispatcher: QrpcDispatcher): void => {
            if (seen.has(dispatcher)) {
                return;
            }
            seen.add(dispatcher);
            if (typeof dispatcher.validatePolicySupport === 'function') {
                dispatcher.validatePolicySupport();
                return;
            }
            if (typeof dispatcher.resolveRoute !== 'function') {
                throw new Error('Protected mode requires every registered dispatcher to provide resolveRoute().');
            }
        };
        for (const dispatcher of this.dispatchers.values()) {
            check(dispatcher);
        }
        if (this.fallback) {
            check(this.fallback);
        }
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
