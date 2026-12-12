import { qRPCServer } from '../remote';
import { rpcRequest, rpcResponse } from '../interfaces';
import { serializationError } from '../utils/serializationError';

/** Build an error response shared by all server transports. */
export const rpcErrorResponse = (
    e: any,
    errMsg: string = 'Error occours when handling request data.',
): rpcResponse => ({
    isErr: true,
    errCode: 1,
    errMsg,
    remoteThrowed: serializationError(e),
});

/**
 * Validate and dispatch a request against a {@link qRPCServer}. Shared by the
 * HTTP and WebSocket transports so validation/dispatch logic lives in one place.
 */
export const dispatchRequest = async <T>(
    qrpcServer: qRPCServer<T>,
    request: rpcRequest,
    ...context: any[]
): Promise<rpcResponse> => {
    try {
        qrpcServer.checkRequestType(request);
        return await qrpcServer.parseMethod(request, ...context);
    } catch (e) {
        return rpcErrorResponse(e);
    }
};
