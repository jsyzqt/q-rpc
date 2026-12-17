"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.dispatchRequest = exports.dispatchCall = exports.rpcErrorResponse = void 0;
const errors_1 = require("../errors");
const context_1 = require("../context");
const remote_1 = require("../remote");
const tasks_1 = require("../tasks");
const metrics_1 = require("../metrics");
const serializationError_1 = require("../utils/serializationError");
const redaction_1 = require("../utils/redaction");
const policy_1 = require("../policy");
/** Build an error response shared by all server transports. */
const rpcErrorResponse = (e, errMsg = 'Error occours when handling request data.') => {
    if (e instanceof errors_1.QrpcError) {
        return { isErr: true, error: (0, redaction_1.sanitizeErrorInfo)(e.toInfo()) };
    }
    return {
        isErr: true,
        error: (0, redaction_1.sanitizeErrorInfo)({
            code: errors_1.QrpcErrorCode.INTERNAL_ERROR,
            message: errMsg,
            origin: 'remote',
            data: (0, serializationError_1.serializationError)(e, { includeStack: false }),
        }),
    };
};
exports.rpcErrorResponse = rpcErrorResponse;
const safeError = (code, message) => ({
    isErr: true,
    error: { code, message, origin: 'remote' },
});
const policyErrorResponse = (e, label) => {
    if (e instanceof errors_1.QrpcError) {
        const error = (0, redaction_1.sanitizeErrorInfo)({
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
    return safeError(errors_1.QrpcErrorCode.INTERNAL_ERROR, message);
};
const emitMetric = metrics_1.emitQrpcMetric;
const buildOutcome = (response, call, started, rejectedByPolicy) => {
    var _a, _b;
    let status = 'ok';
    if (rejectedByPolicy) {
        status = 'rejected';
    }
    else if (response.isErr) {
        status = ((_a = response.error) === null || _a === void 0 ? void 0 : _a.code) === errors_1.QrpcErrorCode.CANCELLED ? 'cancelled' : 'failed';
    }
    return {
        status,
        replayed: (0, context_1.isCallReplayed)(call),
        durationMs: Math.max(0, Date.now() - started),
        code: (_b = response.error) === null || _b === void 0 ? void 0 : _b.code,
    };
};
/**
 * Task/metrics/policy aware dispatch entry shared by all server transports.
 */
const dispatchCall = async (qrpcServer, request, options = {}) => {
    var _a, _b, _c, _d, _e, _f;
    var _g, _h, _j, _k, _l, _m, _o;
    let policyValidation;
    try {
        policyValidation = (0, policy_1.validatePolicyOptions)(options, qrpcServer);
    }
    catch (e) {
        return safeError(errors_1.QrpcErrorCode.INTERNAL_ERROR, 'Invalid policy configuration.');
    }
    const policyEnabled = policyValidation.enabled;
    if (policyEnabled && !(0, remote_1.hasRpcContextStorage)()) {
        return safeError(errors_1.QrpcErrorCode.INTERNAL_ERROR, 'Protected mode requires async call context storage.');
    }
    const policyTimeoutMs = policyValidation.timeoutMs;
    const afterCallTimeoutMs = policyValidation.afterCallTimeoutMs;
    const maxAuditQueue = policyValidation.maxAuditQueue;
    const kind = (_g = options.kind) !== null && _g !== void 0 ? _g : 'call';
    const args = Object.freeze([...((_h = request.args) !== null && _h !== void 0 ? _h : [])]);
    const started = Date.now();
    const call = {
        requestId: request.id,
        service: request.additionID,
        method: request.method,
        transport: (_j = options.transport) !== null && _j !== void 0 ? _j : 'unknown',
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
    let response;
    let route;
    let routeResolved = false;
    let enteredBeforeCall = false;
    let rejectedByPolicy = false;
    let contextSnapshot;
    let beforeCallView;
    try {
        // 1. Format/version validation must happen before any task lookup.
        qrpcServer.checkRequestType(request);
        // 2. Resolve the canonical route and method allowlist without executing.
        const resolver = qrpcServer.resolveRoute;
        if (resolver) {
            route = await resolver.call(qrpcServer, request);
            routeResolved = true;
            if (!route.found) {
                response = safeError(errors_1.QrpcErrorCode.SERVICE_NOT_FOUND, `No service registered for additionID '${request.additionID}'.`);
            }
            else if (!route.callable) {
                response = safeError(errors_1.QrpcErrorCode.METHOD_NOT_FOUND, 'No specified Method.');
            }
            else {
                call.service = route.service;
                call.method = route.method;
            }
        }
        else if (policyEnabled) {
            response = safeError(errors_1.QrpcErrorCode.INTERNAL_ERROR, 'Policy route resolver unavailable.');
        }
        else {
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
            || ((_a = options.meta) === null || _a === void 0 ? void 0 : _a.task) === true;
        const isTaskServiceRoute = !!(route === null || route === void 0 ? void 0 : route.found) && route.service === tasks_1.QRPC_TASK_SERVICE;
        if (!response && isTaskServiceRoute && taskRequested) {
            response = safeError(errors_1.QrpcErrorCode.INVALID_REQUEST, 'Task management calls cannot create nested tasks.');
        }
        // 3. Build trusted per-request context from the server-side policy.
        if (!response && policyEnabled) {
            const policy = options.policy;
            const input = options.policyInput !== undefined
                ? options.policyInput
                : {
                    transport: call.transport,
                    request,
                    extra: options.extra,
                    kind,
                };
            try {
                const resolved = await (0, policy_1.runPolicyHook)('resolveContext', policyTimeoutMs, () => policy.resolveContext(input));
                if (resolved === null || resolved === undefined) {
                    throw new errors_1.QrpcError({
                        code: errors_1.QrpcErrorCode.UNAUTHORIZED,
                        message: 'Unauthorized.',
                        origin: 'remote',
                    });
                }
                contextSnapshot = (0, policy_1.snapshotContext)(resolved);
                call.context = contextSnapshot;
                if (policy.mapLegacyUser) {
                    call.user = await (0, policy_1.runPolicyHook)('resolveContext', policyTimeoutMs, () => policy.mapLegacyUser(contextSnapshot));
                }
                else {
                    // In protected mode never fall back to client-supplied user fields.
                    call.user = undefined;
                }
                (0, context_1.setCallPolicyRuntime)(call, {
                    taskPolicy: options.taskPolicy,
                    timeoutMs: policyTimeoutMs,
                });
                beforeCallView = (0, policy_1.buildPolicyCall)(call, contextSnapshot, kind, args);
            }
            catch (e) {
                response = policyErrorResponse(e, 'resolveContext');
                (0, redaction_1.emitQrpcLog)(options.logger, 'warn', 'Call context resolution failed.', {
                    transport: call.transport,
                    service: (_k = route === null || route === void 0 ? void 0 : route.service) !== null && _k !== void 0 ? _k : 'unknown',
                    method: (_l = route === null || route === void 0 ? void 0 : route.method) !== null && _l !== void 0 ? _l : 'unknown',
                    requestId: call.requestId,
                    code: (_b = response.error) === null || _b === void 0 ? void 0 : _b.code,
                });
            }
        }
        // 4. Execute business authorization before task handling.
        if (!response && policyEnabled && beforeCallView) {
            enteredBeforeCall = true;
            try {
                await (0, policy_1.runPolicyHook)('beforeCall', policyTimeoutMs, () => options.policy.beforeCall(beforeCallView));
            }
            catch (e) {
                rejectedByPolicy = true;
                response = policyErrorResponse(e, 'beforeCall');
                (0, redaction_1.emitQrpcLog)(options.logger, 'warn', 'Call authorization failed.', {
                    transport: call.transport,
                    service: call.service,
                    method: call.method,
                    requestId: call.requestId,
                    code: (_c = response.error) === null || _c === void 0 ? void 0 : _c.code,
                });
            }
        }
        // 5. Execute business method, or task handling after policy success.
        if (!response) {
            const execute = async () => {
                var _a;
                try {
                    return await qrpcServer.parseMethod(request, ...((_a = options.extra) !== null && _a !== void 0 ? _a : []), (0, context_1.markCallContext)(call));
                }
                catch (e) {
                    return (0, exports.rpcErrorResponse)(e);
                }
            };
            const useTask = kind === 'call'
                && !isTaskServiceRoute
                && !!options.taskRegistry
                && taskRequested;
            try {
                response = useTask
                    ? await options.taskRegistry.execute(request, call, execute)
                    : await execute();
            }
            catch (e) {
                response = (0, exports.rpcErrorResponse)(e);
            }
            if (call.taskId !== undefined) {
                response.taskId = call.taskId;
            }
        }
    }
    catch (e) {
        response = (0, exports.rpcErrorResponse)(e);
    }
    if (!response) {
        response = safeError(errors_1.QrpcErrorCode.INTERNAL_ERROR, 'Error occours when handling request data.');
    }
    const finalCall = call;
    // Ensure the context remains available to the business method even when
    // policy execution happened before parseMethod created its ALS store.
    if (contextSnapshot !== undefined && finalCall.context === undefined) {
        finalCall.context = contextSnapshot;
    }
    // 6. Observation hook: called once for every request that entered beforeCall.
    if (enteredBeforeCall && policyEnabled && ((_d = options.policy) === null || _d === void 0 ? void 0 : _d.afterCall)) {
        const outcome = buildOutcome(response, finalCall, started, rejectedByPolicy);
        const view = (0, policy_1.buildPolicyCall)(finalCall, contextSnapshot !== null && contextSnapshot !== void 0 ? contextSnapshot : finalCall.context, kind, args);
        const queued = (0, policy_1.enqueueAuditHook)(options.policy, maxAuditQueue, async () => {
            await options.policy.afterCall(view, outcome);
        });
        if (!queued.accepted) {
            (0, redaction_1.emitQrpcLog)(options.logger, 'warn', 'Audit hook dropped because the queue is full.', {
                transport: finalCall.transport,
                service: finalCall.service,
                method: finalCall.method,
                requestId: finalCall.requestId,
            });
            emitMetric(options.metrics, {
                name: metrics_1.QrpcMetricName.AUDIT_DROPPED_TOTAL,
                type: 'counter',
                value: 1,
                labels: { transport: finalCall.transport },
                timestamp: Date.now(),
            });
        }
        else {
            try {
                await (0, policy_1.runPolicyHook)('afterCall', afterCallTimeoutMs, () => queued.promise);
            }
            catch (e) {
                // Observation failures must not alter the response.
                (0, redaction_1.emitQrpcLog)(options.logger, 'warn', 'Audit hook failed or timed out.', {
                    transport: finalCall.transport,
                    service: finalCall.service,
                    method: finalCall.method,
                    requestId: finalCall.requestId,
                });
                emitMetric(options.metrics, {
                    name: metrics_1.QrpcMetricName.AUDIT_FAILURES_TOTAL,
                    type: 'counter',
                    value: 1,
                    labels: { transport: finalCall.transport },
                    timestamp: Date.now(),
                });
            }
        }
    }
    if (response.isErr && response.error) {
        response.error = (0, redaction_1.sanitizeErrorInfo)(response.error);
    }
    // 7. Metrics: isolate sync/async sink failures from the response.
    if (options.metrics) {
        const routeUsable = routeResolved && !!(route === null || route === void 0 ? void 0 : route.found) && !!(route === null || route === void 0 ? void 0 : route.callable);
        const labels = {
            transport: finalCall.transport,
            service: routeUsable ? route.service : 'unknown',
            method: routeUsable ? route.method : 'unknown',
        };
        const now = Date.now();
        emitMetric(options.metrics, {
            name: metrics_1.QrpcMetricName.CALL_TOTAL,
            type: 'counter',
            value: 1,
            labels,
            timestamp: started,
        });
        emitMetric(options.metrics, {
            name: metrics_1.QrpcMetricName.CALL_DURATION_MS,
            type: 'histogram',
            value: now - started,
            labels,
            timestamp: now,
        });
        if (response.isErr) {
            emitMetric(options.metrics, {
                name: metrics_1.QrpcMetricName.CALL_ERRORS_TOTAL,
                type: 'counter',
                value: 1,
                labels: {
                    ...labels,
                    code: String((_m = (_e = response.error) === null || _e === void 0 ? void 0 : _e.code) !== null && _m !== void 0 ? _m : ''),
                    origin: ['local', 'remote', 'transport', 'protocol'].includes((_o = (_f = response.error) === null || _f === void 0 ? void 0 : _f.origin) !== null && _o !== void 0 ? _o : '')
                        ? response.error.origin
                        : 'unknown',
                },
                timestamp: now,
            });
        }
    }
    return response;
};
exports.dispatchCall = dispatchCall;
/** Backwards-compatible positional wrapper around {@link dispatchCall}. */
const dispatchRequest = async (qrpcServer, request, ...context) => {
    return (0, exports.dispatchCall)(qrpcServer, request, { extra: context });
};
exports.dispatchRequest = dispatchRequest;
//# sourceMappingURL=dispatch.js.map