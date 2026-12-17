import { QrpcAbortSignalLike, QrpcCallKind, QrpcDispatcher, rpcRequest, rpcResponse } from '../interfaces';
import { QrpcTaskRegistry } from '../tasks';
import { QrpcMetrics } from '../metrics';
import { QrpcPolicyOptions } from '../policy';
/** Build an error response shared by all server transports. */
export declare const rpcErrorResponse: (e: any, errMsg?: string) => rpcResponse;
export interface QrpcDispatchOptions extends QrpcPolicyOptions<any, any> {
    transport?: string;
    /** Positional context passed to the business method (req/res, connection, ...). */
    extra?: any[];
    signal?: QrpcAbortSignalLike;
    taskId?: string;
    idempotencyKey?: string;
    deadline?: number;
    meta?: Record<string, any>;
    user?: any;
    taskRegistry?: QrpcTaskRegistry;
    metrics?: QrpcMetrics;
    kind?: QrpcCallKind;
    /** Adapter-constructed input passed to policy.resolveContext(). */
    policyInput?: unknown;
}
/**
 * Task/metrics/policy aware dispatch entry shared by all server transports.
 */
export declare const dispatchCall: (qrpcServer: QrpcDispatcher, request: rpcRequest, options?: QrpcDispatchOptions) => Promise<rpcResponse>;
/** Backwards-compatible positional wrapper around {@link dispatchCall}. */
export declare const dispatchRequest: (qrpcServer: QrpcDispatcher, request: rpcRequest, ...context: any[]) => Promise<rpcResponse>;
//# sourceMappingURL=dispatch.d.ts.map