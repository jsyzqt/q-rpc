import { QrpcAbortSignalLike, QrpcCallContext, QrpcDispatcher, rpcRequest, rpcResponse } from '../interfaces';
import { QrpcError, QrpcErrorCode } from '../errors';
import { markCallContext } from '../context';
import { QrpcTaskRegistry } from '../tasks';
import { QrpcMetricName, QrpcMetrics } from '../metrics';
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

export interface QrpcDispatchOptions {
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
}

/**
 * Task/metrics aware dispatch entry shared by all server transports.
 */
export const dispatchCall = async (
    qrpcServer: QrpcDispatcher,
    request: rpcRequest,
    options: QrpcDispatchOptions = {},
): Promise<rpcResponse> => {
    const call: QrpcCallContext = {
        requestId: request.id,
        service: request.additionID,
        method: request.method,
        transport: options.transport ?? 'unknown',
        taskId: options.taskId,
        idempotencyKey: options.idempotencyKey,
        deadline: options.deadline,
        signal: options.signal,
        meta: options.meta,
        user: options.user,
        startedAt: Date.now(),
    };

    const execute = async (): Promise<rpcResponse> => {
        try {
            qrpcServer.checkRequestType(request);
            return await qrpcServer.parseMethod(request, ...(options.extra ?? []), markCallContext(call));
        } catch (e) {
            return rpcErrorResponse(e);
        }
    };

    const useTask = !!options.taskRegistry
        && (options.idempotencyKey !== undefined
            || options.taskId !== undefined
            || options.meta?.task === true);

    const started = Date.now();
    let response: rpcResponse;
    try {
        response = useTask
            ? await options.taskRegistry!.execute(request, call, execute)
            : await execute();
    } catch (e) {
        response = rpcErrorResponse(e);
    }

    if (call.taskId !== undefined) {
        response.taskId = call.taskId;
    }

    if (options.metrics) {
        const labels = {
            transport: call.transport,
            service: call.service,
            method: call.method,
        };
        const now = Date.now();
        options.metrics.onMetric?.({
            name: QrpcMetricName.CALL_TOTAL,
            type: 'counter',
            value: 1,
            labels,
            timestamp: started,
        });
        options.metrics.onMetric?.({
            name: QrpcMetricName.CALL_DURATION_MS,
            type: 'histogram',
            value: now - started,
            labels,
            timestamp: now,
        });
        if (response.isErr) {
            options.metrics.onMetric?.({
                name: QrpcMetricName.CALL_ERRORS_TOTAL,
                type: 'counter',
                value: 1,
                labels: {
                    ...labels,
                    code: String(response.error?.code ?? ''),
                    origin: response.error?.origin ?? '',
                },
                timestamp: now,
            });
        }
    }

    return response;
};

/** Backwards-compatible positional wrapper around {@link dispatchCall}. */
export const dispatchRequest = async (
    qrpcServer: QrpcDispatcher,
    request: rpcRequest,
    ...context: any[]
): Promise<rpcResponse> => {
    return dispatchCall(qrpcServer, request, { extra: context });
};
