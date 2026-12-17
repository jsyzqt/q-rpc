"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.runPolicyHook = exports.buildPolicyCall = exports.snapshotContext = exports.validatePolicyOptions = exports.DEFAULT_AFTER_CALL_TIMEOUT_MS = exports.DEFAULT_POLICY_TIMEOUT_MS = void 0;
const errors_1 = require("./errors");
exports.DEFAULT_POLICY_TIMEOUT_MS = 10000;
exports.DEFAULT_AFTER_CALL_TIMEOUT_MS = 1000;
const assertFunction = (value, name) => {
    if (typeof value !== 'function') {
        throw new Error(`${name} must be a function.`);
    }
};
const validateDuration = (value, name, fallback) => {
    if (value === undefined) {
        return fallback;
    }
    if (!Number.isFinite(value) || value < 0) {
        throw new Error(`${name} must be a non-negative finite number.`);
    }
    return value;
};
const validateDispatcherSupport = (dispatcher) => {
    const candidate = dispatcher;
    if (typeof candidate.validatePolicySupport === 'function') {
        candidate.validatePolicySupport();
        return;
    }
    if (typeof candidate.resolveRoute !== 'function') {
        throw new Error('Protected mode requires dispatcher.resolveRoute() or a route adapter.');
    }
};
/**
 * Validate and normalize policy options. Protected deployments must configure
 * both a ServerPolicy and a TaskPolicy; configuring only one fails fast.
 */
const validatePolicyOptions = (options, dispatcher) => {
    var _a;
    const mode = (_a = options.policyMode) !== null && _a !== void 0 ? _a : 'disabled';
    if (mode !== 'disabled' && mode !== 'required') {
        throw new Error(`Unsupported policyMode '${String(mode)}'.`);
    }
    const hasPolicy = options.policy !== undefined;
    const hasTaskPolicy = options.taskPolicy !== undefined;
    if (mode === 'required' || hasPolicy || hasTaskPolicy) {
        if (!hasPolicy || !hasTaskPolicy) {
            throw new Error('Protected mode requires both policy and taskPolicy.');
        }
        const policy = options.policy;
        assertFunction(policy.resolveContext, 'policy.resolveContext');
        assertFunction(policy.beforeCall, 'policy.beforeCall');
        if (policy.afterCall !== undefined) {
            assertFunction(policy.afterCall, 'policy.afterCall');
        }
        if (policy.mapLegacyUser !== undefined) {
            assertFunction(policy.mapLegacyUser, 'policy.mapLegacyUser');
        }
        const taskPolicy = options.taskPolicy;
        assertFunction(taskPolicy.getTaskScope, 'taskPolicy.getTaskScope');
        assertFunction(taskPolicy.authorizeTask, 'taskPolicy.authorizeTask');
        if (taskPolicy.getTaskResourceId !== undefined) {
            assertFunction(taskPolicy.getTaskResourceId, 'taskPolicy.getTaskResourceId');
        }
        if (dispatcher) {
            validateDispatcherSupport(dispatcher);
        }
    }
    return {
        enabled: hasPolicy && hasTaskPolicy,
        timeoutMs: validateDuration(options.policyTimeoutMs, 'policyTimeoutMs', exports.DEFAULT_POLICY_TIMEOUT_MS),
        afterCallTimeoutMs: validateDuration(options.afterCallTimeoutMs, 'afterCallTimeoutMs', exports.DEFAULT_AFTER_CALL_TIMEOUT_MS),
    };
};
exports.validatePolicyOptions = validatePolicyOptions;
const cloneAndFreeze = (value, seen) => {
    if (value === null || typeof value !== 'object') {
        return value;
    }
    if (seen.has(value)) {
        return seen.get(value);
    }
    if (value instanceof Date) {
        return new Date(value.getTime());
    }
    const isArray = Array.isArray(value);
    const proto = Object.getPrototypeOf(value);
    if (!isArray && proto !== Object.prototype && proto !== null) {
        return value;
    }
    const out = isArray ? [] : {};
    seen.set(value, out);
    for (const key of Object.keys(value)) {
        Object.defineProperty(out, key, {
            value: cloneAndFreeze(value[key], seen),
            enumerable: true,
            configurable: true,
            writable: true,
        });
    }
    return Object.freeze(out);
};
/** Create an immutable snapshot of a server-built identity context. */
const snapshotContext = (value) => {
    if (value === null || typeof value !== 'object') {
        return value;
    }
    return cloneAndFreeze(value, new WeakMap());
};
exports.snapshotContext = snapshotContext;
/** Build the frozen view passed to policy hooks. */
const buildPolicyCall = (call, context, kind, args) => {
    const view = {
        requestId: call.requestId,
        service: call.service,
        method: call.method,
        transport: call.transport,
        taskId: call.taskId,
        idempotencyKey: call.idempotencyKey,
        deadline: call.deadline,
        signal: call.signal,
        meta: call.meta ? Object.freeze({ ...call.meta }) : undefined,
        user: call.user,
        startedAt: call.startedAt,
        context,
        kind,
        args: Object.freeze([...args]),
    };
    return Object.freeze(view);
};
exports.buildPolicyCall = buildPolicyCall;
/** Run a policy hook with a bounded wait. Late settlement is ignored safely. */
const runPolicyHook = (label, timeoutMs, invoke) => {
    return new Promise((resolve, reject) => {
        let settled = false;
        let timer;
        const finish = (callback) => {
            if (settled) {
                return;
            }
            settled = true;
            if (timer !== undefined) {
                clearTimeout(timer);
            }
            callback();
        };
        if (timeoutMs > 0) {
            timer = setTimeout(() => {
                finish(() => reject(new errors_1.QrpcError({
                    code: errors_1.QrpcErrorCode.TIMEOUT,
                    message: `Policy ${label} timed out.`,
                    origin: 'remote',
                })));
            }, timeoutMs);
        }
        let result;
        try {
            result = invoke();
        }
        catch (e) {
            finish(() => reject(e));
            return;
        }
        Promise.resolve(result).then(value => finish(() => resolve(value)), error => finish(() => reject(error)));
    });
};
exports.runPolicyHook = runPolicyHook;
//# sourceMappingURL=policy.js.map