import { QrpcDispatcher, rpcRequest, rpcResponse } from '../interfaces';
import { QrpcError, QrpcErrorCode } from '../errors';
import { serializationError } from '../utils/serializationError';

/** Build an error response shared by all server transports. */
export const rpcErrorResponse = (
    e: any,
    errMsg: string = 'Error occours when handling request data.',
): rpcResponse => {
    if (e instanceof QrpcError) {
        return { isErr: true, error: e.toInfo() };
    }
    return {
        isErr: true,
        error: {
            code: QrpcErrorCode.INTERNAL_ERROR,
            message: errMsg,
            origin: 'remote',
            data: serializationError(e),
        },
    };
};

/**
 * Validate and dispatch a request against a {@link qRPCServer}. Shared by the
 * HTTP and WebSocket transports so validation/dispatch logic lives in one place.
 */
export const dispatchRequest = async (
    qrpcServer: QrpcDispatcher,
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
