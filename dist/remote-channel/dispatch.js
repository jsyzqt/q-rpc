"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.dispatchRequest = exports.dispatchCall = exports.rpcErrorResponse = void 0;
const errors_1 = require("../errors");
const context_1 = require("../context");
const metrics_1 = require("../metrics");
const serializationError_1 = require("../utils/serializationError");
/** Build an error response shared by all server transports. */
const rpcErrorResponse = (e, errMsg = 'Error occours when handling request data.') => {
    if (e instanceof errors_1.QrpcError) {
        return { isErr: true, error: e.toInfo() };
    }
    return {
        isErr: true,
        error: {
            code: errors_1.QrpcErrorCode.INTERNAL_ERROR,
            message: errMsg,
            origin: 'remote',
            data: (0, serializationError_1.serializationError)(e),
        },
    };
};
exports.rpcErrorResponse = rpcErrorResponse;
/**
 * Task/metrics aware dispatch entry shared by all server transports.
 */
const dispatchCall = async (qrpcServer, request, options = {}) => {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j;
    var _k, _l, _m;
    const call = {
        requestId: request.id,
        service: request.additionID,
        method: request.method,
        transport: (_k = options.transport) !== null && _k !== void 0 ? _k : 'unknown',
        taskId: options.taskId,
        idempotencyKey: options.idempotencyKey,
        deadline: options.deadline,
        signal: options.signal,
        meta: options.meta,
        user: options.user,
        startedAt: Date.now(),
    };
    const execute = async () => {
        var _a;
        try {
            qrpcServer.checkRequestType(request);
            return await qrpcServer.parseMethod(request, ...((_a = options.extra) !== null && _a !== void 0 ? _a : []), (0, context_1.markCallContext)(call));
        }
        catch (e) {
            return (0, exports.rpcErrorResponse)(e);
        }
    };
    const useTask = !!options.taskRegistry
        && (options.idempotencyKey !== undefined
            || options.taskId !== undefined
            || ((_a = options.meta) === null || _a === void 0 ? void 0 : _a.task) === true);
    const started = Date.now();
    let response;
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
    if (options.metrics) {
        const labels = {
            transport: call.transport,
            service: call.service,
            method: call.method,
        };
        const now = Date.now();
        (_c = (_b = options.metrics).onMetric) === null || _c === void 0 ? void 0 : _c.call(_b, {
            name: metrics_1.QrpcMetricName.CALL_TOTAL,
            type: 'counter',
            value: 1,
            labels,
            timestamp: started,
        });
        (_e = (_d = options.metrics).onMetric) === null || _e === void 0 ? void 0 : _e.call(_d, {
            name: metrics_1.QrpcMetricName.CALL_DURATION_MS,
            type: 'histogram',
            value: now - started,
            labels,
            timestamp: now,
        });
        if (response.isErr) {
            (_g = (_f = options.metrics).onMetric) === null || _g === void 0 ? void 0 : _g.call(_f, {
                name: metrics_1.QrpcMetricName.CALL_ERRORS_TOTAL,
                type: 'counter',
                value: 1,
                labels: {
                    ...labels,
                    code: String((_l = (_h = response.error) === null || _h === void 0 ? void 0 : _h.code) !== null && _l !== void 0 ? _l : ''),
                    origin: (_m = (_j = response.error) === null || _j === void 0 ? void 0 : _j.origin) !== null && _m !== void 0 ? _m : '',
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