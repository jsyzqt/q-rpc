import { qRPCServer } from '../remote';
import { rpcRequest, rpcResponse } from '../interfaces';
/** Build an error response shared by all server transports. */
export declare const rpcErrorResponse: (e: any, errMsg?: string) => rpcResponse;
/**
 * Validate and dispatch a request against a {@link qRPCServer}. Shared by the
 * HTTP and WebSocket transports so validation/dispatch logic lives in one place.
 */
export declare const dispatchRequest: <T>(qrpcServer: qRPCServer<T>, request: rpcRequest, ...context: any[]) => Promise<rpcResponse>;
//# sourceMappingURL=dispatch.d.ts.map