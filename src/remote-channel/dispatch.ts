import {
    QrpcAbortSignalLike,
    QrpcCallContext,
    QrpcCallKind,
    QrpcDispatcher,
    QrpcResolvedRoute,
    rpcRequest,
    rpcResponse,
} from '../interfaces';
import { QrpcError, QrpcErrorCode, QrpcErrorInfo } from '../errors';
import { isCallReplayed, markCallContext, setCallPolicyRuntime } from '../context';
import { hasRpcContextStorage } from '../remote';
import { QRPC_TASK_SERVICE, QrpcTaskRegistry } from '../tasks';
import { QrpcMetricName, QrpcMetrics, emitQrpcMetric } from '../metrics';
import { serializationError } from '../utils/serializationError';
import { emitQrpcLog, sanitizeErrorInfo } from '../utils/redaction';
import {
    Call,
    Outcome,
    QrpcPolicyOptions,
    buildPolicyCall,
    enqueueAuditHook,
    runPolicyHook,
    snapshotContext,
    validatePolicyOptions,
} from '../policy';

/** Build an error response shared by all server transports. */
export const rpcErrorResponse = (
    e: any,
    errMsg: string = 'Error occours when handling request data.',
): rpcResponse => {
    if (e instanceof QrpcError) {
        return { isErr: true, error: sanitizeErrorInfo(e.toInfo()) };
    }
    return {
        isErr: true,
        error: sanitizeErrorInfo({
            code: QrpcErrorCode.INTERNAL_ERROR,
            message: errMsg,
            origin: 'remote',
            data: serializationError(e, { includeStack: false }),
        }),
    };
};

const safeError = (code: number, message: string): rpcResponse => ({
    isErr: true,
    error: { code, message, origin: 'remote' },
});

const policyErrorResponse = (e: any, label: string): rpcResponse => {
    if (e instanceof QrpcError) {
        const error: QrpcErrorInfo = sanitizeErrorInfo({
            code: e.code,
            message: e.message,
            origin: 'remote',
        });
        return { isErr: true, error };
    }
    const message = label === 'resolveContext'
        ? 'Failed to build call context.'
        : label === 'beforeCall'
            ? 'Call authorization failed.'
            : 'Policy evaluation failed.';
    return safeError(QrpcErrorCode.INTERNAL_ERROR, message);
};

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

type InternalCall = QrpcCallContext & {
    context?: any;
    kind: QrpcCallKind;
    args: readonly unknown[];
};

const emitMetric = emitQrpcMetric;

const buildOutcome = (
    response: rpcResponse,
    call: InternalCall,
    started: number,
    rejectedByPolicy: boolean,
): Outcome => {
    let status: Outcome['status'] = 'ok';
    if (rejectedByPolicy) {
        status = 'rejected';
    } else if (response.isErr) {
        status = response.error?.code === QrpcErrorCode.CANCELLED ? 'cancelled' : 'failed';
    }
    return {
        status,
        replayed: isCallReplayed(call),
        durationMs: Math.max(0, Date.now() - started),
        code: response.error?.code,
    };
};

/**
 * Task/metrics/policy aware dispatch entry shared by all server transports.
 */
export const dispatchCall = async (
    qrpcServer: QrpcDispatcher,
    request: rpcRequest,
    options: QrpcDispatchOptions = {},
): Promise<rpcResponse> => {
    let policyValidation;
    try {
        policyValidation = validatePolicyOptions(options, qrpcServer);
    } catch (e) {
        return safeError(QrpcErrorCode.INTERNAL_ERROR, 'Invalid policy configuration.');
    }
    const policyEnabled = policyValidation.enabled;
    if (policyEnabled && !hasRpcContextStorage()) {
        return safeError(
            QrpcErrorCode.INTERNAL_ERROR,
            'Protected mode requires async call context storage.',
        );
    }
    const policyTimeoutMs = policyValidation.timeoutMs;
    const afterCallTimeoutMs = policyValidation.afterCallTimeoutMs;
    const maxAuditQueue = policyValidation.maxAuditQueue;
    const kind = options.kind ?? 'call';
    const args = Object.freeze([...(request.args ?? [])]) as readonly unknown[];
    const started = Date.now();
    const call: InternalCall = {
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
        startedAt: started,
        kind,
        args,
    };

    let response: rpcResponse | undefined;
    let route: QrpcResolvedRoute | undefined;
    let routeResolved = false;
    let enteredBeforeCall = false;
    let rejectedByPolicy = false;
    let contextSnapshot: Readonly<any> | undefined;
    let beforeCallView: Call<any> | undefined;

    try {
        // 1. Format/version validation must happen before any task lookup.
        qrpcServer.checkRequestType(request);

        // 2. Resolve the canonical route and method allowlist without executing.
        const resolver = qrpcServer.resolveRoute;
        if (resolver) {
            route = await resolver.call(qrpcServer, request);
            routeResolved = true;
            if (!route.found) {
                response = safeError(
                    QrpcErrorCode.SERVICE_NOT_FOUND,
                    `No service registered for additionID '${request.additionID}'.`,
                );
            } else if (!route.callable) {
                response = safeError(QrpcErrorCode.METHOD_NOT_FOUND, 'No specified Method.');
            } else {
                call.service = route.service;
                call.method = route.method;
            }
        } else if (policyEnabled) {
            response = safeError(QrpcErrorCode.INTERNAL_ERROR, 'Policy route resolver unavailable.');
        } else {
            route = {
                service: request.additionID,
                method: request.method,
                found: true,
                callable: true,
            };
        }

        // Task management calls may not themselves create nested tasks.
        const taskRequested = options.idempotencyKey !== undefined
            || options.taskId !== undefined
            || options.meta?.task === true;
        const isTaskServiceRoute = !!route?.found && route.service === QRPC_TASK_SERVICE;
        if (!response && isTaskServiceRoute && taskRequested) {
            response = safeError(
                QrpcErrorCode.INVALID_REQUEST,
                'Task management calls cannot create nested tasks.',
            );
        }

        // 3. Build trusted per-request context from the server-side policy.
        if (!response && policyEnabled) {
            const policy = options.policy!;
            const input = options.policyInput !== undefined
                ? options.policyInput
                : {
                    transport: call.transport,
                    request,
                    extra: options.extra,
                    kind,
                };
            try {
                const resolved = await runPolicyHook(
                    'resolveContext',
                    policyTimeoutMs,
                    () => policy.resolveContext(input),
                );
                if (resolved === null || resolved === undefined) {
                    throw new QrpcError({
                        code: QrpcErrorCode.UNAUTHORIZED,
                        message: 'Unauthorized.',
                        origin: 'remote',
                    });
                }
                contextSnapshot = snapshotContext(resolved);
                call.context = contextSnapshot;
                if (policy.mapLegacyUser) {
                    call.user = await runPolicyHook(
                        'resolveContext',
                        policyTimeoutMs,
                        () => policy.mapLegacyUser!(contextSnapshot!),
                    );
                } else {
                    // In protected mode never fall back to client-supplied user fields.
                    call.user = undefined;
                }
                setCallPolicyRuntime(call, {
                    taskPolicy: options.taskPolicy,
                    timeoutMs: policyTimeoutMs,
                });
                beforeCallView = buildPolicyCall(call, contextSnapshot, kind, args);
            } catch (e) {
                response = policyErrorResponse(e, 'resolveContext');
                emitQrpcLog(options.logger, 'warn', 'Call context resolution failed.', {
                    transport: call.transport,
                    service: route?.service ?? 'unknown',
                    method: route?.method ?? 'unknown',
                    requestId: call.requestId,
                    code: response.error?.code,
                });
            }
        }

        // 4. Execute business authorization before task handling.
        if (!response && policyEnabled && beforeCallView) {
            enteredBeforeCall = true;
            try {
                await runPolicyHook(
                    'beforeCall',
                    policyTimeoutMs,
                    () => options.policy!.beforeCall(beforeCallView!),
                );
            } catch (e) {
                rejectedByPolicy = true;
                response = policyErrorResponse(e, 'beforeCall');
                emitQrpcLog(options.logger, 'warn', 'Call authorization failed.', {
                    transport: call.transport,
                    service: call.service,
                    method: call.method,
                    requestId: call.requestId,
                    code: response.error?.code,
                });
            }
        }

        // 5. Execute business method, or task handling after policy success.
        if (!response) {
            const execute = async (): Promise<rpcResponse> => {
                try {
                    return await qrpcServer.parseMethod(
                        request,
                        ...(options.extra ?? []),
                        markCallContext(call),
                    );
                } catch (e) {
                    return rpcErrorResponse(e);
                }
            };

            const useTask = kind === 'call'
                && !isTaskServiceRoute
                && !!options.taskRegistry
                && taskRequested;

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
        }
    } catch (e) {
        response = rpcErrorResponse(e);
    }

    if (!response) {
        response = safeError(QrpcErrorCode.INTERNAL_ERROR, 'Error occours when handling request data.');
    }

    const finalCall = call;
    // Ensure the context remains available to the business method even when
    // policy execution happened before parseMethod created its ALS store.
    if (contextSnapshot !== undefined && finalCall.context === undefined) {
        finalCall.context = contextSnapshot;
    }

    // 6. Observation hook: called once for every request that entered beforeCall.
    if (enteredBeforeCall && policyEnabled && options.policy?.afterCall) {
        const outcome = buildOutcome(response, finalCall, started, rejectedByPolicy);
        const view = buildPolicyCall(
            finalCall,
            contextSnapshot ?? finalCall.context,
            kind,
            args,
        );
        const queued = enqueueAuditHook(
            options.policy!,
            maxAuditQueue,
            async () => {
                await options.policy!.afterCall!(view, outcome);
            },
        );
        if (!queued.accepted) {
            emitQrpcLog(options.logger, 'warn', 'Audit hook dropped because the queue is full.', {
                transport: finalCall.transport,
                service: finalCall.service,
                method: finalCall.method,
                requestId: finalCall.requestId,
            });
            emitMetric(options.metrics, {
                name: QrpcMetricName.AUDIT_DROPPED_TOTAL,
                type: 'counter',
                value: 1,
                labels: { transport: finalCall.transport },
                timestamp: Date.now(),
            });
        } else {
            try {
                await runPolicyHook(
                    'afterCall',
                    afterCallTimeoutMs,
                    () => queued.promise,
                );
            } catch (e) {
                // Observation failures must not alter the response.
                emitQrpcLog(options.logger, 'warn', 'Audit hook failed or timed out.', {
                    transport: finalCall.transport,
                    service: finalCall.service,
                    method: finalCall.method,
                    requestId: finalCall.requestId,
                });
                emitMetric(options.metrics, {
                    name: QrpcMetricName.AUDIT_FAILURES_TOTAL,
                    type: 'counter',
                    value: 1,
                    labels: { transport: finalCall.transport },
                    timestamp: Date.now(),
                });
            }
        }
    }

    if (response.isErr && response.error) {
        response.error = sanitizeErrorInfo(response.error);
    }

    // 7. Metrics: isolate sync/async sink failures from the response.
    if (options.metrics) {
        const routeUsable = routeResolved && !!route?.found && !!route?.callable;
        const labels = {
            transport: finalCall.transport,
            service: routeUsable ? route!.service : 'unknown',
            method: routeUsable ? route!.method : 'unknown',
        };
        const now = Date.now();
        emitMetric(options.metrics, {
            name: QrpcMetricName.CALL_TOTAL,
            type: 'counter',
            value: 1,
            labels,
            timestamp: started,
        });
        emitMetric(options.metrics, {
            name: QrpcMetricName.CALL_DURATION_MS,
            type: 'histogram',
            value: now - started,
            labels,
            timestamp: now,
        });
        if (response.isErr) {
            emitMetric(options.metrics, {
                name: QrpcMetricName.CALL_ERRORS_TOTAL,
                type: 'counter',
                value: 1,
                labels: {
                    ...labels,
                    code: String(response.error?.code ?? ''),
                    origin: ['local', 'remote', 'transport', 'protocol'].includes(response.error?.origin ?? '')
                        ? response.error!.origin
                        : 'unknown',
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
