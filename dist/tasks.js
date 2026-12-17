"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.QrpcTaskService = exports.QrpcTaskRegistry = exports.InMemoryTaskStore = exports.estimateTaskResultBytes = exports.SequentialTaskIdGenerator = exports.QrpcTaskUnknownError = exports.QRPC_TASK_SERVICE = void 0;
const errors_1 = require("./errors");
const remote_1 = require("./remote");
const context_1 = require("./context");
const random_id_1 = require("./utils/random-id");
const taskDigest_1 = require("./utils/taskDigest");
const policy_1 = require("./policy");
exports.QRPC_TASK_SERVICE = '__qrpc_task';
/** Thrown by a business executor when device/operation state cannot be confirmed. */
class QrpcTaskUnknownError extends errors_1.QrpcError {
    constructor(message = 'Task outcome is unknown.') {
        super({
            code: errors_1.QrpcErrorCode.TASK_STATE_UNKNOWN,
            message,
            origin: 'remote',
        });
        this.name = 'QrpcTaskUnknownError';
    }
}
exports.QrpcTaskUnknownError = QrpcTaskUnknownError;
class SequentialTaskIdGenerator {
    next() {
        return `task_${(0, random_id_1.getUniqueID)()}`;
    }
}
exports.SequentialTaskIdGenerator = SequentialTaskIdGenerator;
const encodeTuple = (parts) => {
    return parts.map(part => `${part.length}:${part}`).join('|');
};
const releaseLegacyIdempotency = (index, key, expectedTaskId) => {
    if (index.get(key) !== expectedTaskId) {
        return false;
    }
    return index.delete(key);
};
const resultDeadlineOf = (record) => {
    var _a;
    return (_a = record.resultExpiresAt) !== null && _a !== void 0 ? _a : record.expiresAt;
};
const idempotencyDeadlineOf = (record) => {
    var _a;
    return (_a = record.idempotencyExpiresAt) !== null && _a !== void 0 ? _a : record.expiresAt;
};
/** Rough deterministic byte estimate used for result quota accounting. */
const estimateTaskResultBytes = (value, seen, depth = 0) => {
    if (value === undefined) {
        return 4;
    }
    if (value === null) {
        return 4;
    }
    const type = typeof value;
    if (type === 'string') {
        if (typeof TextEncoder !== 'undefined') {
            return new TextEncoder().encode(value).length;
        }
        return value.length * 2;
    }
    if (type === 'number') {
        return 8;
    }
    if (type === 'boolean') {
        return 5;
    }
    if (type === 'bigint') {
        return value.toString().length + 2;
    }
    if (type !== 'object') {
        return 8;
    }
    if (typeof ArrayBuffer !== 'undefined' && value instanceof ArrayBuffer) {
        return value.byteLength;
    }
    if (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView(value)) {
        return value.byteLength;
    }
    if (typeof Blob !== 'undefined' && value instanceof Blob) {
        return value.size;
    }
    if (depth > 20) {
        return 32;
    }
    const active = seen !== null && seen !== void 0 ? seen : new WeakSet();
    if (active.has(value)) {
        return 8;
    }
    active.add(value);
    try {
        if (Array.isArray(value)) {
            let total = 2;
            for (const item of value) {
                total += (0, exports.estimateTaskResultBytes)(item, active, depth + 1) + 1;
            }
            return total;
        }
        if (value instanceof Map) {
            let total = 2;
            for (const [key, item] of value.entries()) {
                total += (0, exports.estimateTaskResultBytes)(key, active, depth + 1)
                    + (0, exports.estimateTaskResultBytes)(item, active, depth + 1) + 2;
            }
            return total;
        }
        if (value instanceof Set) {
            let total = 2;
            for (const item of value.values()) {
                total += (0, exports.estimateTaskResultBytes)(item, active, depth + 1) + 1;
            }
            return total;
        }
        let total = 2;
        for (const key of Object.keys(value)) {
            total += key.length + (0, exports.estimateTaskResultBytes)(value[key], active, depth + 1) + 3;
        }
        return total;
    }
    finally {
        active.delete(value);
    }
};
exports.estimateTaskResultBytes = estimateTaskResultBytes;
const hasScopedStoreMethods = (value) => {
    return !!value
        && typeof value.begin === 'function'
        && typeof value.get === 'function'
        && typeof value.update === 'function'
        && typeof value.findByIdempotency === 'function'
        && typeof value.deleteResult === 'function'
        && typeof value.releaseIdempotency === 'function';
};
class InMemoryTaskStore {
    constructor(clock = () => Date.now()) {
        this.clock = clock;
        // Phase 1 legacy storage (unscoped), kept for backwards compatibility.
        this.tasks = new Map();
        this.idempotency = new Map();
        // Phase 2 scoped storage with independent idempotency index and digests.
        this.scopedTasks = new Map();
        this.scopedIdempotency = new Map();
    }
    begin(recordOrScope, maybeRecord, digest) {
        var _a;
        var _b;
        if (typeof recordOrScope !== 'string') {
            const record = recordOrScope;
            if (this.tasks.has(record.taskId)) {
                return { created: false, record: this.tasks.get(record.taskId) };
            }
            if (record.idempotencyKey) {
                const existingId = this.idempotency.get(record.idempotencyKey);
                if (existingId && this.tasks.has(existingId)) {
                    return { created: false, record: this.tasks.get(existingId) };
                }
            }
            this.tasks.set(record.taskId, record);
            if (record.idempotencyKey) {
                this.idempotency.set(record.idempotencyKey, record.taskId);
            }
            return { created: true, record };
        }
        const scope = recordOrScope;
        const input = maybeRecord;
        let scopeTasks = this.scopedTasks.get(scope);
        if (scopeTasks === null || scopeTasks === void 0 ? void 0 : scopeTasks.has(input.taskId)) {
            const existing = scopeTasks.get(input.taskId);
            return { status: 'existing', record: existing, digest: existing.digest };
        }
        if (input.idempotencyKey !== undefined) {
            const key = encodeTuple([scope, input.service, input.method, input.idempotencyKey]);
            const existingEntry = this.scopedIdempotency.get(key);
            const existing = existingEntry
                ? (_a = this.scopedTasks.get(existingEntry.scope)) === null || _a === void 0 ? void 0 : _a.get(existingEntry.taskId)
                : undefined;
            if (existing) {
                const idemDeadline = idempotencyDeadlineOf(existing);
                if (idemDeadline !== undefined && idemDeadline <= this.clock()) {
                    this.scopedIdempotency.delete(key);
                }
                else {
                    return { status: 'existing', record: existing, digest: existing.digest };
                }
            }
            else if (existingEntry) {
                this.scopedIdempotency.delete(key);
            }
        }
        if (!scopeTasks) {
            scopeTasks = new Map();
            this.scopedTasks.set(scope, scopeTasks);
        }
        const stored = {
            ...input,
            version: (_b = input.version) !== null && _b !== void 0 ? _b : 1,
            digest: digest !== null && digest !== void 0 ? digest : input.digest,
        };
        scopeTasks.set(stored.taskId, stored);
        if (stored.idempotencyKey !== undefined) {
            const key = encodeTuple([scope, stored.service, stored.method, stored.idempotencyKey]);
            this.scopedIdempotency.set(key, { scope, taskId: stored.taskId });
        }
        return { status: 'created', record: stored, digest: stored.digest };
    }
    get(scopeOrTaskId, maybeTaskId) {
        var _a;
        if (maybeTaskId === undefined) {
            return this.tasks.get(scopeOrTaskId);
        }
        return (_a = this.scopedTasks.get(scopeOrTaskId)) === null || _a === void 0 ? void 0 : _a.get(maybeTaskId);
    }
    update(scopeOrTaskId, taskIdOrPatch, maybeCondition, maybePatch) {
        var _a;
        var _b;
        if (typeof taskIdOrPatch !== 'string') {
            const record = this.tasks.get(scopeOrTaskId);
            if (!record) {
                return;
            }
            Object.assign(record, taskIdOrPatch, { updatedAt: this.clock() });
            return;
        }
        const scope = scopeOrTaskId;
        const taskId = taskIdOrPatch;
        const condition = maybeCondition !== null && maybeCondition !== void 0 ? maybeCondition : {};
        const patch = maybePatch !== null && maybePatch !== void 0 ? maybePatch : {};
        const record = (_a = this.scopedTasks.get(scope)) === null || _a === void 0 ? void 0 : _a.get(taskId);
        if (!record) {
            return undefined;
        }
        if (condition.expectedVersion !== undefined && record.version !== condition.expectedVersion) {
            return undefined;
        }
        if (condition.expectedStatuses && !condition.expectedStatuses.includes(record.status)) {
            return undefined;
        }
        const nextVersion = ((_b = record.version) !== null && _b !== void 0 ? _b : 0) + 1;
        Object.assign(record, patch, { updatedAt: this.clock(), version: nextVersion });
        return record;
    }
    delete(taskId) {
        const record = this.tasks.get(taskId);
        this.tasks.delete(taskId);
        if ((record === null || record === void 0 ? void 0 : record.idempotencyKey) !== undefined) {
            releaseLegacyIdempotency(this.idempotency, record.idempotencyKey, taskId);
        }
    }
    findByIdempotencyKey(key) {
        const taskId = this.idempotency.get(key);
        if (!taskId) {
            return undefined;
        }
        const record = this.tasks.get(taskId);
        if (!record) {
            this.idempotency.delete(key);
            return undefined;
        }
        const idemDeadline = idempotencyDeadlineOf(record);
        if (idemDeadline !== undefined && idemDeadline <= this.clock()) {
            this.idempotency.delete(key);
            return undefined;
        }
        return record;
    }
    findByIdempotency(scope, service, method, idempotencyKey) {
        var _a;
        const key = encodeTuple([scope, service, method, idempotencyKey]);
        const entry = this.scopedIdempotency.get(key);
        if (!entry) {
            return undefined;
        }
        const record = (_a = this.scopedTasks.get(entry.scope)) === null || _a === void 0 ? void 0 : _a.get(entry.taskId);
        if (!record) {
            this.scopedIdempotency.delete(key);
            return undefined;
        }
        const idemDeadline = idempotencyDeadlineOf(record);
        if (idemDeadline !== undefined && idemDeadline <= this.clock()) {
            this.scopedIdempotency.delete(key);
            return undefined;
        }
        return { record, digest: record.digest };
    }
    findByIdempotencyByKey(scope, idempotencyKey) {
        const matches = [];
        const scopeTasks = this.scopedTasks.get(scope);
        if (!scopeTasks) {
            return matches;
        }
        const now = this.clock();
        for (const record of scopeTasks.values()) {
            if (record.idempotencyKey !== idempotencyKey) {
                continue;
            }
            const idemDeadline = idempotencyDeadlineOf(record);
            if (idemDeadline !== undefined && idemDeadline <= now) {
                continue;
            }
            matches.push({ record, digest: record.digest });
        }
        return matches;
    }
    deleteResult(scope, taskId) {
        var _a;
        var _b;
        const record = (_a = this.scopedTasks.get(scope)) === null || _a === void 0 ? void 0 : _a.get(taskId);
        if (!record) {
            return;
        }
        if (record.result !== undefined || record.error !== undefined) {
            delete record.result;
            delete record.error;
            record.updatedAt = this.clock();
            record.version = ((_b = record.version) !== null && _b !== void 0 ? _b : 0) + 1;
        }
    }
    releaseIdempotency(scope, service, method, idempotencyKey, expectedTaskId) {
        const key = encodeTuple([scope, service, method, idempotencyKey]);
        const entry = this.scopedIdempotency.get(key);
        if (!entry || entry.scope !== scope) {
            return;
        }
        if (expectedTaskId !== undefined && entry.taskId !== expectedTaskId) {
            return;
        }
        this.scopedIdempotency.delete(key);
    }
    stats() {
        const now = this.clock();
        let records = 0;
        let resultBytes = 0;
        for (const scopeTasks of this.scopedTasks.values()) {
            for (const record of scopeTasks.values()) {
                const resultDeadline = resultDeadlineOf(record);
                const idemDeadline = idempotencyDeadlineOf(record);
                const resultExpired = resultDeadline !== undefined && resultDeadline <= now;
                const idempotencyExpired = idemDeadline !== undefined && idemDeadline <= now;
                // Fully expired tombstones are retained for consistent TASK_EXPIRED
                // reads but do not consume live capacity quota.
                if (!(resultExpired && idempotencyExpired)) {
                    records++;
                }
                if (!resultExpired) {
                    if (record.result !== undefined) {
                        resultBytes += (0, exports.estimateTaskResultBytes)(record.result);
                    }
                    else if (record.error !== undefined) {
                        resultBytes += (0, exports.estimateTaskResultBytes)(record.error);
                    }
                }
            }
        }
        return { records, resultBytes };
    }
    purgeExpired(now = this.clock()) {
        var _a;
        var _b, _c, _d;
        for (const record of this.tasks.values()) {
            const resultDeadline = resultDeadlineOf(record);
            if (resultDeadline !== undefined && resultDeadline <= now) {
                if (record.result !== undefined || record.error !== undefined) {
                    delete record.result;
                    delete record.error;
                    record.updatedAt = now;
                    record.version = ((_b = record.version) !== null && _b !== void 0 ? _b : 0) + 1;
                }
            }
            const idemDeadline = idempotencyDeadlineOf(record);
            if (idemDeadline !== undefined && idemDeadline <= now && record.idempotencyKey !== undefined) {
                // Never remove a newer lifecycle's index that reused the same key.
                releaseLegacyIdempotency(this.idempotency, record.idempotencyKey, record.taskId);
            }
        }
        // Scoped tasks retain a tombstone (so reads can report TASK_EXPIRED),
        // while the result body and idempotency index are cleaned independently.
        for (const [scope, scopeTasks] of this.scopedTasks) {
            for (const record of scopeTasks.values()) {
                const resultDeadline = (_c = record.resultExpiresAt) !== null && _c !== void 0 ? _c : record.expiresAt;
                if (resultDeadline !== undefined && resultDeadline <= now) {
                    this.deleteResult(scope, record.taskId);
                }
                const idemDeadline = (_d = record.idempotencyExpiresAt) !== null && _d !== void 0 ? _d : record.expiresAt;
                if (idemDeadline !== undefined && idemDeadline <= now && record.idempotencyKey !== undefined) {
                    // An old tombstone must not delete an index entry that now
                    // belongs to a newer task reusing the same idempotency key.
                    this.releaseIdempotency(scope, record.service, record.method, record.idempotencyKey, record.taskId);
                }
            }
        }
        for (const [key, entry] of this.scopedIdempotency) {
            const record = (_a = this.scopedTasks.get(entry.scope)) === null || _a === void 0 ? void 0 : _a.get(entry.taskId);
            if (!record) {
                this.scopedIdempotency.delete(key);
            }
        }
    }
}
exports.InMemoryTaskStore = InMemoryTaskStore;
const isTerminal = (status) => {
    return status === 'succeeded'
        || status === 'failed'
        || status === 'cancelled'
        || status === 'unknown'
        || status === 'expired';
};
/** States that start result/idempotency retention timers. `unknown` is not one of them. */
const isExplicitTerminal = (status) => {
    return status === 'succeeded'
        || status === 'failed'
        || status === 'cancelled';
};
const classifyExecutorResponse = (response) => {
    var _a, _b;
    if (!response.isErr) {
        return 'succeeded';
    }
    if (((_a = response.error) === null || _a === void 0 ? void 0 : _a.code) === errors_1.QrpcErrorCode.CANCELLED) {
        return 'cancelled';
    }
    if (((_b = response.error) === null || _b === void 0 ? void 0 : _b.code) === errors_1.QrpcErrorCode.TASK_STATE_UNKNOWN) {
        return 'unknown';
    }
    return 'failed';
};
const cancelledError = () => ({
    code: errors_1.QrpcErrorCode.CANCELLED,
    message: 'Task cancelled.',
    origin: 'remote',
});
const unknownStateError = (taskId) => new errors_1.QrpcError({
    code: errors_1.QrpcErrorCode.TASK_STATE_UNKNOWN,
    message: `Task '${taskId}' state is unknown and requires reconciliation.`,
    origin: 'remote',
});
const delay = (ms) => new Promise(resolve => {
    setTimeout(resolve, ms);
});
const taskNotFound = (taskId) => new errors_1.QrpcError({
    code: errors_1.QrpcErrorCode.TASK_NOT_FOUND,
    message: `Task '${taskId}' not found.`,
    origin: 'remote',
});
const taskExpired = (taskId) => new errors_1.QrpcError({
    code: errors_1.QrpcErrorCode.TASK_EXPIRED,
    message: `Task '${taskId}' expired.`,
    origin: 'remote',
});
const idempotencyConflict = () => new errors_1.QrpcError({
    code: errors_1.QrpcErrorCode.IDEMPOTENCY_CONFLICT,
    message: 'Idempotency key conflicts with an existing task.',
    origin: 'remote',
});
const sanitizeTaskPolicyError = (e, fallbackMessage) => {
    if (e instanceof errors_1.QrpcError) {
        return new errors_1.QrpcError({
            code: e.code,
            message: e.message,
            origin: 'remote',
        });
    }
    return new errors_1.QrpcError({
        code: errors_1.QrpcErrorCode.INTERNAL_ERROR,
        message: fallbackMessage,
        origin: 'remote',
    });
};
const runtimeFromCall = (call) => {
    var _a;
    const runtime = (0, context_1.getCallPolicyRuntime)(call);
    if (!(runtime === null || runtime === void 0 ? void 0 : runtime.taskPolicy)) {
        return undefined;
    }
    return {
        taskPolicy: runtime.taskPolicy,
        timeoutMs: (_a = runtime.timeoutMs) !== null && _a !== void 0 ? _a : policy_1.DEFAULT_POLICY_TIMEOUT_MS,
    };
};
const currentTaskRuntime = () => {
    const call = (0, remote_1.getRpcCallContext)();
    if (!call) {
        return undefined;
    }
    const runtime = runtimeFromCall(call);
    if (!runtime) {
        return undefined;
    }
    return { ...runtime, call };
};
const policyCallView = (call) => { var _a, _b; return (0, policy_1.buildPolicyCall)(call, call.context, (_a = call.kind) !== null && _a !== void 0 ? _a : 'call', (_b = call.args) !== null && _b !== void 0 ? _b : []); };
const runTaskPolicy = async (runtime, label, fallbackMessage, invoke) => {
    try {
        return await (0, policy_1.runPolicyHook)(label, runtime.timeoutMs, invoke);
    }
    catch (e) {
        throw sanitizeTaskPolicyError(e, fallbackMessage);
    }
};
const resolveTaskScopeForCall = async (call, runtime) => {
    const view = policyCallView(call);
    const scope = await runTaskPolicy(runtime, 'getTaskScope', 'Task scope resolution failed.', () => runtime.taskPolicy.getTaskScope(view));
    if (typeof scope !== 'string' || scope.trim().length === 0) {
        throw new errors_1.QrpcError({
            code: errors_1.QrpcErrorCode.UNAUTHORIZED,
            message: 'Task scope is required.',
            origin: 'remote',
        });
    }
    return scope;
};
const resolveTaskResourceIdForCall = async (call, runtime) => {
    if (!runtime.taskPolicy.getTaskResourceId) {
        return undefined;
    }
    const view = policyCallView(call);
    const resourceId = await runTaskPolicy(runtime, 'getTaskResourceId', 'Task resource resolution failed.', () => runtime.taskPolicy.getTaskResourceId(view));
    if (resourceId !== undefined && typeof resourceId !== 'string') {
        throw new errors_1.QrpcError({
            code: errors_1.QrpcErrorCode.INTERNAL_ERROR,
            message: 'Task resource resolution failed.',
            origin: 'remote',
        });
    }
    return resourceId;
};
const taskRefFromRecord = (record, scope) => ({
    taskId: record.taskId,
    service: record.service,
    method: record.method,
    status: record.status,
    scope,
    ...(record.resourceId !== undefined ? { resourceId: record.resourceId } : {}),
});
const authorizeTaskForCall = async (call, runtime, action, task) => {
    const view = policyCallView(call);
    await runTaskPolicy(runtime, 'authorizeTask', 'Task authorization failed.', () => runtime.taskPolicy.authorizeTask(view, action, task));
};
const toTaskView = (record) => {
    const view = {
        taskId: record.taskId,
        service: record.service,
        method: record.method,
        status: record.status,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
    };
    if (record.expiresAt !== undefined) {
        view.expiresAt = record.expiresAt;
    }
    if (record.resultExpiresAt !== undefined) {
        view.resultExpiresAt = record.resultExpiresAt;
    }
    if (record.idempotencyExpiresAt !== undefined) {
        view.idempotencyExpiresAt = record.idempotencyExpiresAt;
    }
    if (record.cancelRequestedAt !== undefined) {
        view.cancelRequestedAt = record.cancelRequestedAt;
    }
    if (record.cancelledAt !== undefined) {
        view.cancelledAt = record.cancelledAt;
    }
    if (record.resourceId !== undefined) {
        view.resourceId = record.resourceId;
    }
    if (record.result !== undefined) {
        view.result = record.result;
    }
    if (record.error !== undefined) {
        view.error = record.error;
    }
    return view;
};
/**
 * At-least-once task execution with idempotent replay. Wrap every dispatched
 * call through this registry when task/idempotency semantics are requested.
 */
class QrpcTaskRegistry {
    constructor(options = {}) {
        var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m, _o, _p;
        this.pendingTaskCreates = 0;
        this.pendingResultBytes = 0;
        this.activeWaiters = 0;
        this.inflight = new Map();
        this.clock = (_a = options.clock) !== null && _a !== void 0 ? _a : (() => Date.now());
        const defaultStore = new InMemoryTaskStore(this.clock);
        this.store = (_b = options.store) !== null && _b !== void 0 ? _b : defaultStore;
        this.scopedStore = (_c = options.scopedStore) !== null && _c !== void 0 ? _c : (hasScopedStoreMethods(this.store) ? this.store : undefined);
        this.idGenerator = (_d = options.idGenerator) !== null && _d !== void 0 ? _d : new SequentialTaskIdGenerator();
        const legacyTtl = (_e = options.taskTtlMs) !== null && _e !== void 0 ? _e : 5 * 60 * 1000;
        const resultRetentionMs = (_f = options.resultRetentionMs) !== null && _f !== void 0 ? _f : legacyTtl;
        const idempotencyRetentionMs = (_g = options.idempotencyRetentionMs) !== null && _g !== void 0 ? _g : legacyTtl;
        const executionTimeoutMs = (_h = options.executionTimeoutMs) !== null && _h !== void 0 ? _h : 0;
        for (const [name, value] of [
            ['taskTtlMs', legacyTtl],
            ['resultRetentionMs', resultRetentionMs],
            ['idempotencyRetentionMs', idempotencyRetentionMs],
            ['executionTimeoutMs', executionTimeoutMs],
        ]) {
            if (!Number.isFinite(value) || value < 0) {
                throw new Error(`${name} must be a non-negative finite number.`);
            }
        }
        if (idempotencyRetentionMs < resultRetentionMs) {
            throw new Error('idempotencyRetentionMs must be greater than or equal to resultRetentionMs.');
        }
        this.executionTimeoutMs = executionTimeoutMs;
        this.resultRetentionMs = resultRetentionMs;
        this.idempotencyRetentionMs = idempotencyRetentionMs;
        this.defaultWaitTimeoutMs = (_j = options.defaultWaitTimeoutMs) !== null && _j !== void 0 ? _j : 30000;
        this.pollIntervalMs = (_k = options.pollIntervalMs) !== null && _k !== void 0 ? _k : 25;
        this.maxTaskRecords = (_l = options.maxTaskRecords) !== null && _l !== void 0 ? _l : 10000;
        this.maxTotalResultBytes = (_m = options.maxTotalResultBytes) !== null && _m !== void 0 ? _m : 50 * 1024 * 1024;
        this.maxSingleResultBytes = (_o = options.maxSingleResultBytes) !== null && _o !== void 0 ? _o : 5 * 1024 * 1024;
        this.maxWaiters = (_p = options.maxWaiters) !== null && _p !== void 0 ? _p : 1024;
        for (const [name, value] of [
            ['maxTaskRecords', this.maxTaskRecords],
            ['maxTotalResultBytes', this.maxTotalResultBytes],
            ['maxSingleResultBytes', this.maxSingleResultBytes],
            ['maxWaiters', this.maxWaiters],
        ]) {
            if (!Number.isFinite(value) || value < 0) {
                throw new Error(`${name} must be a non-negative finite number.`);
            }
        }
    }
    quotaError(message) {
        return new errors_1.QrpcError({
            code: errors_1.QrpcErrorCode.OVERLOADED,
            message,
            origin: 'remote',
        });
    }
    now() {
        return this.clock();
    }
    retentionPatch(now) {
        const resultExpiresAt = now + this.resultRetentionMs;
        return {
            resultExpiresAt,
            idempotencyExpiresAt: now + this.idempotencyRetentionMs,
            expiresAt: resultExpiresAt,
        };
    }
    get taskStore() {
        return this.store;
    }
    get scopedTaskStore() {
        return this.scopedStore;
    }
    isTaskExpired(record) {
        const deadline = resultDeadlineOf(record);
        return deadline !== undefined && deadline <= this.now();
    }
    isIdempotencyExpired(record) {
        const deadline = idempotencyDeadlineOf(record);
        return deadline !== undefined && deadline <= this.now();
    }
    inflightKey(scope, taskId) {
        return scope === undefined ? taskId : encodeTuple(['scope', scope, taskId]);
    }
    async execute(request, call, executor) {
        const runtime = runtimeFromCall(call);
        if (runtime) {
            return this.executeScoped(request, call, executor, runtime);
        }
        return this.executeLegacy(request, call, executor);
    }
    async executeLegacy(request, call, executor) {
        var _a;
        var _b, _c, _d;
        const now = this.now();
        const idempotencyKey = call.idempotencyKey;
        // Never derive ownership from client-controlled metadata.
        const owner = (_a = call.user) === null || _a === void 0 ? void 0 : _a.id;
        let existing;
        if (idempotencyKey && this.store.findByIdempotencyKey) {
            existing = await this.store.findByIdempotencyKey(idempotencyKey);
        }
        else if (call.taskId) {
            existing = await this.store.get(call.taskId);
        }
        if (existing) {
            call.taskId = existing.taskId;
            const deadline = resultDeadlineOf(existing);
            if (deadline !== undefined && deadline <= now) {
                return { isErr: true, error: { code: errors_1.QrpcErrorCode.TASK_EXPIRED, message: `Task '${existing.taskId}' expired.`, origin: 'remote' } };
            }
            if (existing.status === 'unknown') {
                return { isErr: true, error: unknownStateError(existing.taskId).toInfo() };
            }
            (0, context_1.markCallReplayed)(call);
            return this.replayOrWait(existing, call);
        }
        const taskId = (_b = call.taskId) !== null && _b !== void 0 ? _b : await this.idGenerator.next({
            service: call.service,
            method: call.method,
            idempotencyKey,
            meta: call.meta,
        });
        const record = {
            taskId,
            idempotencyKey,
            service: call.service,
            method: call.method,
            status: 'queued',
            createdAt: now,
            updatedAt: now,
            meta: call.meta,
            owner,
        };
        const begun = await this.store.begin(record);
        if (!begun.created) {
            call.taskId = begun.record.taskId;
            const deadline = resultDeadlineOf(begun.record);
            if (deadline !== undefined && deadline <= now) {
                return { isErr: true, error: { code: errors_1.QrpcErrorCode.TASK_EXPIRED, message: `Task '${begun.record.taskId}' expired.`, origin: 'remote' } };
            }
            if (begun.record.status === 'unknown') {
                return { isErr: true, error: unknownStateError(begun.record.taskId).toInfo() };
            }
            (0, context_1.markCallReplayed)(call);
            return this.replayOrWait(begun.record, call);
        }
        call.taskId = record.taskId;
        const controller = new AbortController();
        const entry = {
            controller,
            managedCancel: false,
        };
        this.inflight.set(record.taskId, entry);
        const externalSignal = call.signal;
        if (externalSignal) {
            if (externalSignal.aborted) {
                controller.abort();
            }
            else {
                externalSignal.addEventListener('abort', () => controller.abort());
            }
        }
        call.signal = controller.signal;
        let timeoutTimer;
        if (this.executionTimeoutMs > 0) {
            timeoutTimer = setTimeout(() => {
                entry.timeoutRequested = true;
                if (!controller.signal.aborted) {
                    controller.abort();
                }
            }, this.executionTimeoutMs);
        }
        try {
            await this.store.update(record.taskId, { status: 'running' });
            const response = await executor();
            if (entry.managedCancel || entry.timeoutRequested) {
                const finalStatus = classifyExecutorResponse(response);
                if (finalStatus === 'succeeded') {
                    const bytes = (0, exports.estimateTaskResultBytes)(response.remoteReturned);
                    if (this.maxSingleResultBytes > 0 && bytes > this.maxSingleResultBytes) {
                        const error = {
                            code: errors_1.QrpcErrorCode.OVERLOADED,
                            message: 'Task result exceeds single-result size limit.',
                            origin: 'remote',
                        };
                        await this.finish(record.taskId, 'failed', { error });
                        return { isErr: true, error };
                    }
                    await this.finish(record.taskId, 'succeeded', { result: response.remoteReturned });
                }
                else if (finalStatus === 'cancelled') {
                    await this.finish(record.taskId, 'cancelled', { error: (_c = response.error) !== null && _c !== void 0 ? _c : cancelledError() });
                }
                else if (finalStatus === 'unknown') {
                    await this.store.update(record.taskId, { status: 'unknown', error: response.error });
                }
                else {
                    await this.finish(record.taskId, 'failed', { error: response.error });
                }
                return response;
            }
            if (controller.signal.aborted) {
                const error = cancelledError();
                await this.finish(record.taskId, 'cancelled', { error });
                return { isErr: true, error };
            }
            if (response.isErr) {
                await this.finish(record.taskId, 'failed', { error: response.error });
            }
            else {
                const bytes = (0, exports.estimateTaskResultBytes)(response.remoteReturned);
                if (this.maxSingleResultBytes > 0 && bytes > this.maxSingleResultBytes) {
                    const error = {
                        code: errors_1.QrpcErrorCode.OVERLOADED,
                        message: 'Task result exceeds single-result size limit.',
                        origin: 'remote',
                    };
                    await this.finish(record.taskId, 'failed', { error });
                    return { isErr: true, error };
                }
                await this.finish(record.taskId, 'succeeded', { result: response.remoteReturned });
            }
            return response;
        }
        catch (e) {
            const error = e instanceof errors_1.QrpcError
                ? e.toInfo()
                : {
                    code: errors_1.QrpcErrorCode.INTERNAL_ERROR,
                    message: (_d = e === null || e === void 0 ? void 0 : e.message) !== null && _d !== void 0 ? _d : 'Task failed.',
                    origin: 'remote',
                };
            if (entry.managedCancel || entry.timeoutRequested) {
                const finalStatus = error.code === errors_1.QrpcErrorCode.CANCELLED
                    ? 'cancelled'
                    : error.code === errors_1.QrpcErrorCode.TASK_STATE_UNKNOWN
                        ? 'unknown'
                        : 'failed';
                if (finalStatus === 'unknown') {
                    await this.store.update(record.taskId, { status: 'unknown', error });
                }
                else {
                    await this.finish(record.taskId, finalStatus, { error });
                }
            }
            else {
                await this.finish(record.taskId, 'failed', { error });
            }
            return { isErr: true, error };
        }
        finally {
            if (timeoutTimer !== undefined) {
                clearTimeout(timeoutTimer);
            }
            this.inflight.delete(record.taskId);
            if (this.store.purgeExpired) {
                await this.store.purgeExpired();
            }
        }
    }
    async executeScoped(request, call, executor, runtime) {
        var _a, _b, _c;
        var _d, _e, _f, _g, _h, _j, _k, _l, _m, _o, _p, _q, _r, _s, _t;
        const scoped = this.scopedStore;
        if (!scoped) {
            throw new errors_1.QrpcError({
                code: errors_1.QrpcErrorCode.INTERNAL_ERROR,
                message: 'Scoped task store is required in protected mode.',
                origin: 'remote',
            });
        }
        const now = this.now();
        const idempotencyKey = call.idempotencyKey;
        const scope = await resolveTaskScopeForCall(call, runtime);
        const digest = await (0, taskDigest_1.computeTaskDigest)((_e = (_d = call.args) !== null && _d !== void 0 ? _d : request.args) !== null && _e !== void 0 ? _e : []);
        const callService = call.service;
        const callMethod = call.method;
        const clientTaskId = call.taskId;
        let keyBundle;
        let taskRecord;
        if (idempotencyKey !== undefined) {
            keyBundle = await scoped.findByIdempotency(scope, callService, callMethod, idempotencyKey);
            if (keyBundle && this.isIdempotencyExpired(keyBundle.record)) {
                await scoped.releaseIdempotency(scope, callService, callMethod, idempotencyKey, keyBundle.record.taskId);
                keyBundle = undefined;
            }
        }
        if (clientTaskId !== undefined) {
            taskRecord = await scoped.get(scope, clientTaskId);
        }
        let candidate;
        let conflictAfterAuth = false;
        if (idempotencyKey !== undefined && clientTaskId !== undefined) {
            if (keyBundle && taskRecord) {
                candidate = { record: keyBundle.record, digest: (_f = keyBundle.digest) !== null && _f !== void 0 ? _f : keyBundle.record.digest };
                conflictAfterAuth = keyBundle.record.taskId !== taskRecord.taskId;
            }
            else if (keyBundle) {
                candidate = { record: keyBundle.record, digest: (_g = keyBundle.digest) !== null && _g !== void 0 ? _g : keyBundle.record.digest };
                conflictAfterAuth = keyBundle.record.taskId !== clientTaskId;
            }
            else if (taskRecord) {
                candidate = { record: taskRecord, digest: taskRecord.digest };
                conflictAfterAuth = taskRecord.idempotencyKey !== idempotencyKey;
            }
            else {
                throw taskNotFound(clientTaskId);
            }
        }
        else if (idempotencyKey !== undefined) {
            if (keyBundle) {
                candidate = { record: keyBundle.record, digest: (_h = keyBundle.digest) !== null && _h !== void 0 ? _h : keyBundle.record.digest };
            }
        }
        else if (clientTaskId !== undefined) {
            if (!taskRecord) {
                throw taskNotFound(clientTaskId);
            }
            candidate = { record: taskRecord, digest: taskRecord.digest };
        }
        if (candidate) {
            const record = candidate.record;
            await authorizeTaskForCall(call, runtime, 'replay', taskRefFromRecord(record, scope));
            if (conflictAfterAuth) {
                throw idempotencyConflict();
            }
            if (record.service !== callService || record.method !== callMethod) {
                throw idempotencyConflict();
            }
            if (clientTaskId !== undefined && record.taskId !== clientTaskId) {
                throw idempotencyConflict();
            }
            if (!(0, taskDigest_1.taskDigestsEqual)((_j = candidate.digest) !== null && _j !== void 0 ? _j : record.digest, digest)) {
                throw idempotencyConflict();
            }
            call.taskId = record.taskId;
            if (this.isTaskExpired(record)) {
                throw taskExpired(record.taskId);
            }
            if (record.status === 'unknown') {
                throw unknownStateError(record.taskId);
            }
            (0, context_1.markCallReplayed)(call);
            return this.replayOrWaitScoped(scope, record, call, runtime);
        }
        // Protected mode never creates a new task with a client-chosen taskId.
        if (clientTaskId !== undefined) {
            throw taskNotFound(clientTaskId);
        }
        const taskId = await this.idGenerator.next({
            service: callService,
            method: callMethod,
            idempotencyKey,
            meta: call.meta,
        });
        const resourceId = await resolveTaskResourceIdForCall(call, runtime);
        const record = {
            taskId,
            idempotencyKey,
            service: callService,
            method: callMethod,
            status: 'queued',
            createdAt: now,
            updatedAt: now,
            owner: (_a = call.user) === null || _a === void 0 ? void 0 : _a.id,
            resourceId,
            digest,
        };
        await authorizeTaskForCall(call, runtime, 'create', taskRefFromRecord(record, scope));
        const taskStats = (_b = scoped.stats) === null || _b === void 0 ? void 0 : _b.call(scoped);
        if (this.maxTaskRecords > 0
            && (((_k = taskStats === null || taskStats === void 0 ? void 0 : taskStats.records) !== null && _k !== void 0 ? _k : 0) + this.pendingTaskCreates) >= this.maxTaskRecords) {
            throw this.quotaError('Task capacity exceeded.');
        }
        this.pendingTaskCreates++;
        let begun;
        try {
            begun = await scoped.begin(scope, record, digest);
            if (begun.status !== 'created' && begun.record && idempotencyKey !== undefined && this.isIdempotencyExpired(begun.record)) {
                await scoped.releaseIdempotency(scope, callService, callMethod, idempotencyKey, begun.record.taskId);
                begun = await scoped.begin(scope, record, digest);
            }
        }
        finally {
            this.pendingTaskCreates--;
        }
        if (begun.status !== 'created') {
            const existing = begun.record;
            if (!existing) {
                throw idempotencyConflict();
            }
            await authorizeTaskForCall(call, runtime, 'replay', taskRefFromRecord(existing, scope));
            if (begun.status === 'conflict'
                || existing.service !== callService
                || existing.method !== callMethod
                || !(0, taskDigest_1.taskDigestsEqual)((_l = begun.digest) !== null && _l !== void 0 ? _l : existing.digest, digest)) {
                throw idempotencyConflict();
            }
            call.taskId = existing.taskId;
            if (this.isTaskExpired(existing)) {
                throw taskExpired(existing.taskId);
            }
            if (existing.status === 'unknown') {
                throw unknownStateError(existing.taskId);
            }
            (0, context_1.markCallReplayed)(call);
            return this.replayOrWaitScoped(scope, existing, call, runtime);
        }
        const created = (_m = begun.record) !== null && _m !== void 0 ? _m : record;
        call.taskId = created.taskId;
        const controller = new AbortController();
        const key = this.inflightKey(scope, created.taskId);
        const entry = { controller };
        this.inflight.set(key, entry);
        // The request signal only ends a caller wait; it must not cancel an
        // already-started device task on disconnect/timeout.
        call.signal = controller.signal;
        let timeoutTimer;
        if (this.executionTimeoutMs > 0) {
            timeoutTimer = setTimeout(() => {
                entry.timeoutRequested = true;
                if (!controller.signal.aborted) {
                    controller.abort();
                }
            }, this.executionTimeoutMs);
        }
        let current = created;
        try {
            const running = await scoped.update(scope, created.taskId, { expectedVersion: current.version, expectedStatuses: ['queued'] }, { status: 'running' });
            if (!running) {
                const latest = await scoped.get(scope, created.taskId);
                if ((latest === null || latest === void 0 ? void 0 : latest.status) === 'cancelled') {
                    return { isErr: true, error: (_o = latest.error) !== null && _o !== void 0 ? _o : cancelledError() };
                }
                if ((latest === null || latest === void 0 ? void 0 : latest.status) === 'unknown') {
                    return { isErr: true, error: (_p = latest.error) !== null && _p !== void 0 ? _p : { code: errors_1.QrpcErrorCode.TASK_STATE_UNKNOWN, message: 'Task outcome is unknown.', origin: 'remote' } };
                }
                if (latest) {
                    current = latest;
                }
            }
            else {
                current = running;
            }
            const response = await executor();
            const finalStatus = classifyExecutorResponse(response);
            if (finalStatus === 'succeeded') {
                const resultBytes = (0, exports.estimateTaskResultBytes)(response.remoteReturned);
                const resultStats = (_c = scoped.stats) === null || _c === void 0 ? void 0 : _c.call(scoped);
                const withinSingle = this.maxSingleResultBytes === 0 || resultBytes <= this.maxSingleResultBytes;
                const withinTotal = this.maxTotalResultBytes === 0
                    || (((_q = resultStats === null || resultStats === void 0 ? void 0 : resultStats.resultBytes) !== null && _q !== void 0 ? _q : 0) + this.pendingResultBytes + resultBytes) <= this.maxTotalResultBytes;
                if (!withinSingle || !withinTotal) {
                    const error = {
                        code: errors_1.QrpcErrorCode.OVERLOADED,
                        message: !withinSingle
                            ? 'Task result exceeds single-result size limit.'
                            : 'Task result exceeds total-result size limit.',
                        origin: 'remote',
                    };
                    await this.finalizeScoped(scope, created.taskId, 'failed', { error });
                    return { isErr: true, error };
                }
                this.pendingResultBytes += resultBytes;
                try {
                    await this.finalizeScoped(scope, created.taskId, 'succeeded', { result: response.remoteReturned });
                }
                finally {
                    this.pendingResultBytes -= resultBytes;
                }
            }
            else if (finalStatus === 'cancelled') {
                await this.finalizeScoped(scope, created.taskId, 'cancelled', { error: (_r = response.error) !== null && _r !== void 0 ? _r : cancelledError() });
            }
            else if (finalStatus === 'unknown') {
                await this.finalizeScoped(scope, created.taskId, 'unknown', { error: response.error });
                return { isErr: true, error: (_s = response.error) !== null && _s !== void 0 ? _s : { code: errors_1.QrpcErrorCode.TASK_STATE_UNKNOWN, message: 'Task outcome is unknown.', origin: 'remote' } };
            }
            else {
                await this.finalizeScoped(scope, created.taskId, 'failed', { error: response.error });
            }
            return response;
        }
        catch (e) {
            const error = e instanceof errors_1.QrpcError
                ? e.toInfo()
                : {
                    code: errors_1.QrpcErrorCode.INTERNAL_ERROR,
                    message: (_t = e === null || e === void 0 ? void 0 : e.message) !== null && _t !== void 0 ? _t : 'Task failed.',
                    origin: 'remote',
                };
            const finalStatus = error.code === errors_1.QrpcErrorCode.CANCELLED
                ? 'cancelled'
                : error.code === errors_1.QrpcErrorCode.TASK_STATE_UNKNOWN
                    ? 'unknown'
                    : 'failed';
            await this.finalizeScoped(scope, created.taskId, finalStatus, { error });
            return { isErr: true, error };
        }
        finally {
            if (timeoutTimer !== undefined) {
                clearTimeout(timeoutTimer);
            }
            this.inflight.delete(key);
            if (scoped.purgeExpired) {
                await scoped.purgeExpired(this.now());
            }
        }
    }
    async replayOrWait(record, call) {
        var _a, _b, _c;
        if (record.status === 'succeeded') {
            return { isErr: false, remoteReturned: record.result };
        }
        if (record.status === 'failed') {
            return { isErr: true, error: record.error };
        }
        if (record.status === 'unknown') {
            return {
                isErr: true,
                error: (_a = record.error) !== null && _a !== void 0 ? _a : {
                    code: errors_1.QrpcErrorCode.TASK_STATE_UNKNOWN,
                    message: `Task '${record.taskId}' state is unknown and requires reconciliation.`,
                    origin: 'remote',
                },
            };
        }
        if (record.status === 'cancelled' || record.status === 'expired') {
            return {
                isErr: true,
                error: (_b = record.error) !== null && _b !== void 0 ? _b : {
                    code: record.status === 'expired' ? errors_1.QrpcErrorCode.TASK_EXPIRED : errors_1.QrpcErrorCode.CANCELLED,
                    message: `Task ${record.status}.`,
                    origin: 'remote',
                },
            };
        }
        const waited = await this.wait(record.taskId, this.waitTimeout(call));
        return waited.status === 'succeeded'
            ? { isErr: false, remoteReturned: waited.result }
            : {
                isErr: true,
                error: (_c = waited.error) !== null && _c !== void 0 ? _c : {
                    code: errors_1.QrpcErrorCode.INTERNAL_ERROR,
                    message: `Task ${waited.status}.`,
                    origin: 'remote',
                },
            };
    }
    async replayOrWaitScoped(scope, record, call, runtime) {
        const toTerminalResponse = async (resultRecord) => {
            var _a, _b, _c;
            await authorizeTaskForCall(call, runtime, 'readResult', taskRefFromRecord(resultRecord, scope));
            if (resultRecord.status === 'succeeded') {
                return { isErr: false, remoteReturned: resultRecord.result };
            }
            if (resultRecord.status === 'failed') {
                return { isErr: true, error: resultRecord.error };
            }
            if (resultRecord.status === 'unknown') {
                return {
                    isErr: true,
                    error: (_a = resultRecord.error) !== null && _a !== void 0 ? _a : {
                        code: errors_1.QrpcErrorCode.TASK_STATE_UNKNOWN,
                        message: `Task '${resultRecord.taskId}' state is unknown and requires reconciliation.`,
                        origin: 'remote',
                    },
                };
            }
            if (resultRecord.status === 'cancelled' || resultRecord.status === 'expired') {
                return {
                    isErr: true,
                    error: (_b = resultRecord.error) !== null && _b !== void 0 ? _b : {
                        code: resultRecord.status === 'expired' ? errors_1.QrpcErrorCode.TASK_EXPIRED : errors_1.QrpcErrorCode.CANCELLED,
                        message: `Task ${resultRecord.status}.`,
                        origin: 'remote',
                    },
                };
            }
            return {
                isErr: true,
                error: (_c = resultRecord.error) !== null && _c !== void 0 ? _c : {
                    code: errors_1.QrpcErrorCode.INTERNAL_ERROR,
                    message: `Task ${resultRecord.status}.`,
                    origin: 'remote',
                },
            };
        };
        if (isTerminal(record.status)) {
            return toTerminalResponse(record);
        }
        const waited = await this.waitScoped(scope, record.taskId, this.waitTimeout(call), call.signal);
        if (this.isTaskExpired(waited)) {
            await authorizeTaskForCall(call, runtime, 'readResult', taskRefFromRecord(waited, scope));
            throw taskExpired(waited.taskId);
        }
        return toTerminalResponse(waited);
    }
    waitTimeout(call) {
        if (call.deadline !== undefined) {
            return Math.max(1, call.deadline - this.now());
        }
        return this.defaultWaitTimeoutMs;
    }
    async finish(taskId, status, patch) {
        const now = this.now();
        const extra = {};
        if (status === 'cancelled') {
            extra.cancelledAt = now;
        }
        await this.store.update(taskId, {
            status,
            ...this.retentionPatch(now),
            ...extra,
            ...patch,
        });
    }
    async finalizeScoped(scope, taskId, status, patch) {
        const scoped = this.scopedStore;
        const latest = await scoped.get(scope, taskId);
        if (!latest) {
            return undefined;
        }
        const now = this.now();
        const updatePatch = {
            status,
            ...patch,
        };
        if (isExplicitTerminal(status)) {
            Object.assign(updatePatch, this.retentionPatch(now));
            if (status === 'cancelled') {
                updatePatch.cancelledAt = now;
            }
        }
        else if (status === 'unknown') {
            // Unknown tasks retain their operation/idempotency record without
            // ordinary result TTL until reconciled.
            updatePatch.resultExpiresAt = undefined;
            updatePatch.idempotencyExpiresAt = undefined;
            updatePatch.expiresAt = undefined;
        }
        return scoped.update(scope, taskId, { expectedVersion: latest.version, expectedStatuses: ['queued', 'running', 'cancelling'] }, updatePatch);
    }
    async get(taskId, owner) {
        const record = await this.store.get(taskId);
        if (!record) {
            return undefined;
        }
        this.checkOwner(record, owner);
        const deadline = resultDeadlineOf(record);
        if (deadline !== undefined && deadline <= this.now()) {
            return { ...record, status: 'expired' };
        }
        return record;
    }
    async getByIdempotencyKey(key, owner) {
        if (!this.store.findByIdempotencyKey) {
            return undefined;
        }
        const record = await this.store.findByIdempotencyKey(key);
        if (!record) {
            return undefined;
        }
        this.checkOwner(record, owner);
        const deadline = resultDeadlineOf(record);
        if (deadline !== undefined && deadline <= this.now()) {
            return { ...record, status: 'expired' };
        }
        return record;
    }
    async getScoped(scope, taskId) {
        if (!this.scopedStore) {
            throw new errors_1.QrpcError({
                code: errors_1.QrpcErrorCode.INTERNAL_ERROR,
                message: 'Scoped task store is required in protected mode.',
                origin: 'remote',
            });
        }
        return this.scopedStore.get(scope, taskId);
    }
    async getByIdempotencyKeyScoped(scope, service, method, idempotencyKey) {
        if (!this.scopedStore) {
            throw new errors_1.QrpcError({
                code: errors_1.QrpcErrorCode.INTERNAL_ERROR,
                message: 'Scoped task store is required in protected mode.',
                origin: 'remote',
            });
        }
        const match = await this.scopedStore.findByIdempotency(scope, service, method, idempotencyKey);
        return match === null || match === void 0 ? void 0 : match.record;
    }
    async findByIdempotencyKeyScoped(scope, idempotencyKey) {
        if (!this.scopedStore) {
            throw new errors_1.QrpcError({
                code: errors_1.QrpcErrorCode.INTERNAL_ERROR,
                message: 'Scoped task store is required in protected mode.',
                origin: 'remote',
            });
        }
        if (!this.scopedStore.findByIdempotencyByKey) {
            throw new errors_1.QrpcError({
                code: errors_1.QrpcErrorCode.INVALID_REQUEST,
                message: 'Task lookup requires service, method and idempotency key.',
                origin: 'remote',
            });
        }
        const matches = await this.scopedStore.findByIdempotencyByKey(scope, idempotencyKey);
        return matches.map(match => match.record);
    }
    async cancel(taskId, owner) {
        const record = await this.get(taskId, owner);
        if (!record) {
            throw taskNotFound(taskId);
        }
        if (isTerminal(record.status)) {
            return record;
        }
        const inflight = this.inflight.get(taskId);
        if (inflight) {
            inflight.controller.abort();
        }
        const error = {
            code: errors_1.QrpcErrorCode.CANCELLED,
            message: 'Task cancelled.',
            origin: 'remote',
        };
        await this.finish(taskId, 'cancelled', { error });
        return (await this.store.get(taskId));
    }
    async requestCancel(taskId, owner) {
        const record = await this.get(taskId, owner);
        if (!record) {
            throw taskNotFound(taskId);
        }
        if (record.status === 'unknown' || record.status === 'expired') {
            return { accepted: false, taskId, status: record.status };
        }
        if (isTerminal(record.status)) {
            return { accepted: false, taskId, status: record.status };
        }
        if (record.status === 'cancelling') {
            return { accepted: true, taskId, status: 'cancelling' };
        }
        if (record.status === 'queued') {
            const now = this.now();
            await this.store.update(taskId, {
                status: 'cancelled',
                error: cancelledError(),
                cancelledAt: now,
                ...this.retentionPatch(now),
            });
            return { accepted: true, taskId, status: 'cancelled' };
        }
        if (record.status === 'running') {
            const entry = this.inflight.get(taskId);
            if (entry && !entry.cancelRequested) {
                entry.cancelRequested = true;
                entry.managedCancel = true;
                if (!entry.controller.signal.aborted) {
                    entry.controller.abort();
                }
            }
            await this.store.update(taskId, {
                status: 'cancelling',
                cancelRequestedAt: this.now(),
            });
            return { accepted: true, taskId, status: 'cancelling' };
        }
        return { accepted: false, taskId, status: record.status };
    }
    async cancelScoped(scope, taskId) {
        const scoped = this.scopedStore;
        if (!scoped) {
            throw new errors_1.QrpcError({
                code: errors_1.QrpcErrorCode.INTERNAL_ERROR,
                message: 'Scoped task store is required in protected mode.',
                origin: 'remote',
            });
        }
        await this.requestCancelScoped(scope, taskId);
        return (await scoped.get(scope, taskId));
    }
    async requestCancelScoped(scope, taskId) {
        const scoped = this.scopedStore;
        if (!scoped) {
            throw new errors_1.QrpcError({
                code: errors_1.QrpcErrorCode.INTERNAL_ERROR,
                message: 'Scoped task store is required in protected mode.',
                origin: 'remote',
            });
        }
        while (true) {
            const record = await scoped.get(scope, taskId);
            if (!record) {
                throw taskNotFound(taskId);
            }
            if (record.status === 'unknown') {
                return { accepted: false, taskId, status: 'unknown' };
            }
            if (isTerminal(record.status)) {
                return { accepted: false, taskId, status: record.status };
            }
            if (record.status === 'cancelling') {
                return { accepted: true, taskId, status: 'cancelling' };
            }
            if (record.status === 'queued') {
                const cancelledNow = this.now();
                const updated = await scoped.update(scope, taskId, { expectedVersion: record.version, expectedStatuses: ['queued'] }, {
                    status: 'cancelled',
                    error: cancelledError(),
                    cancelledAt: cancelledNow,
                    ...this.retentionPatch(cancelledNow),
                });
                if (updated) {
                    return { accepted: true, taskId, status: 'cancelled' };
                }
                continue;
            }
            if (record.status === 'running') {
                const updated = await scoped.update(scope, taskId, { expectedVersion: record.version, expectedStatuses: ['running'] }, {
                    status: 'cancelling',
                    cancelRequestedAt: this.now(),
                });
                if (!updated) {
                    continue;
                }
                const entry = this.inflight.get(this.inflightKey(scope, taskId));
                if (entry && !entry.cancelRequested) {
                    entry.cancelRequested = true;
                    if (!entry.controller.signal.aborted) {
                        entry.controller.abort();
                    }
                }
                return { accepted: true, taskId, status: 'cancelling' };
            }
            return { accepted: false, taskId, status: record.status };
        }
    }
    async resolveUnknownScoped(scope, taskId, resolution) {
        var _a;
        const scoped = this.scopedStore;
        if (!scoped) {
            throw new errors_1.QrpcError({
                code: errors_1.QrpcErrorCode.INTERNAL_ERROR,
                message: 'Scoped task store is required in protected mode.',
                origin: 'remote',
            });
        }
        const record = await scoped.get(scope, taskId);
        if (!record) {
            throw taskNotFound(taskId);
        }
        if (record.status !== 'unknown') {
            throw new errors_1.QrpcError({
                code: errors_1.QrpcErrorCode.INVALID_REQUEST,
                message: 'Task is not in unknown state.',
                origin: 'remote',
            });
        }
        const patch = resolution.status === 'succeeded'
            ? { result: resolution.result, error: undefined }
            : {
                error: (_a = resolution.error) !== null && _a !== void 0 ? _a : (resolution.status === 'cancelled'
                    ? cancelledError()
                    : { code: errors_1.QrpcErrorCode.INTERNAL_ERROR, message: 'Task failed.', origin: 'remote' }),
            };
        const updated = await scoped.update(scope, taskId, { expectedVersion: record.version, expectedStatuses: ['unknown'] }, {
            status: resolution.status,
            ...patch,
            ...this.retentionPatch(this.now()),
        });
        if (!updated) {
            throw new errors_1.QrpcError({
                code: errors_1.QrpcErrorCode.TASK_IN_PROGRESS,
                message: 'Task state changed concurrently.',
                origin: 'remote',
            });
        }
        return updated;
    }
    async resolveUnknown(taskId, resolution, owner) {
        var _a;
        const record = await this.get(taskId, owner);
        if (!record) {
            throw taskNotFound(taskId);
        }
        if (record.status !== 'unknown') {
            throw new errors_1.QrpcError({
                code: errors_1.QrpcErrorCode.INVALID_REQUEST,
                message: 'Task is not in unknown state.',
                origin: 'remote',
            });
        }
        const patch = resolution.status === 'succeeded'
            ? { result: resolution.result, error: undefined }
            : {
                error: (_a = resolution.error) !== null && _a !== void 0 ? _a : (resolution.status === 'cancelled'
                    ? cancelledError()
                    : { code: errors_1.QrpcErrorCode.INTERNAL_ERROR, message: 'Task failed.', origin: 'remote' }),
            };
        const now = this.now();
        await this.store.update(taskId, {
            status: resolution.status,
            ...this.retentionPatch(now),
            ...(resolution.status === 'cancelled' ? { cancelledAt: now } : {}),
            ...patch,
        });
        return (await this.store.get(taskId));
    }
    async wait(taskId, timeoutMs, owner) {
        if (this.maxWaiters > 0 && this.activeWaiters >= this.maxWaiters) {
            throw this.quotaError('Too many task waiters.');
        }
        this.activeWaiters++;
        try {
            const waitMs = timeoutMs !== null && timeoutMs !== void 0 ? timeoutMs : this.defaultWaitTimeoutMs;
            const deadline = this.now() + waitMs;
            while (true) {
                const record = await this.store.get(taskId);
                if (!record) {
                    throw taskNotFound(taskId);
                }
                this.checkOwner(record, owner);
                const deadlineAt = resultDeadlineOf(record);
                if (deadlineAt !== undefined && deadlineAt <= this.now()) {
                    return { ...record, status: 'expired' };
                }
                if (isTerminal(record.status)) {
                    return record;
                }
                if (this.now() >= deadline) {
                    throw new errors_1.QrpcError({
                        code: errors_1.QrpcErrorCode.TIMEOUT,
                        message: `Task '${taskId}' wait timeout after ${waitMs}ms.`,
                        origin: 'remote',
                    });
                }
                await delay(this.pollIntervalMs);
            }
        }
        finally {
            this.activeWaiters--;
        }
    }
    async waitScoped(scope, taskId, timeoutMs, signal) {
        const scoped = this.scopedStore;
        if (!scoped) {
            throw new errors_1.QrpcError({
                code: errors_1.QrpcErrorCode.INTERNAL_ERROR,
                message: 'Scoped task store is required in protected mode.',
                origin: 'remote',
            });
        }
        if (this.maxWaiters > 0 && this.activeWaiters >= this.maxWaiters) {
            throw this.quotaError('Too many task waiters.');
        }
        this.activeWaiters++;
        try {
            const waitMs = timeoutMs !== null && timeoutMs !== void 0 ? timeoutMs : this.defaultWaitTimeoutMs;
            const deadline = this.now() + waitMs;
            while (true) {
                if (signal === null || signal === void 0 ? void 0 : signal.aborted) {
                    throw new errors_1.QrpcError({
                        code: errors_1.QrpcErrorCode.CANCELLED,
                        message: 'Wait cancelled.',
                        origin: 'remote',
                    });
                }
                const record = await scoped.get(scope, taskId);
                if (!record) {
                    throw taskNotFound(taskId);
                }
                if (this.isTaskExpired(record)) {
                    return { ...record, status: 'expired' };
                }
                if (isTerminal(record.status)) {
                    return record;
                }
                if (this.now() >= deadline) {
                    throw new errors_1.QrpcError({
                        code: errors_1.QrpcErrorCode.TIMEOUT,
                        message: `Task '${taskId}' wait timeout after ${waitMs}ms.`,
                        origin: 'remote',
                    });
                }
                await delay(this.pollIntervalMs);
            }
        }
        finally {
            this.activeWaiters--;
        }
    }
    checkOwner(record, owner) {
        if (record.owner !== undefined && owner !== undefined && record.owner !== owner) {
            throw new errors_1.QrpcError({
                code: errors_1.QrpcErrorCode.FORBIDDEN,
                message: 'Task does not belong to this caller.',
                origin: 'remote',
            });
        }
    }
}
exports.QrpcTaskRegistry = QrpcTaskRegistry;
const currentTaskOwner = () => {
    var _a;
    const call = (0, remote_1.getRpcCallContext)();
    return (_a = call === null || call === void 0 ? void 0 : call.user) === null || _a === void 0 ? void 0 : _a.id;
};
/** Built-in task service, register it under {@link QRPC_TASK_SERVICE}. */
class QrpcTaskService {
    constructor(registry) {
        this.registry = registry;
    }
    async get(taskId) {
        const runtime = currentTaskRuntime();
        if (!runtime) {
            const record = await this.registry.get(taskId, currentTaskOwner());
            if (!record) {
                throw taskNotFound(taskId);
            }
            if (record.status === 'expired' || this.registry.isTaskExpired(record)) {
                throw taskExpired(taskId);
            }
            return toTaskView(record);
        }
        const scope = await resolveTaskScopeForCall(runtime.call, runtime);
        const record = await this.registry.getScoped(scope, taskId);
        if (!record) {
            throw taskNotFound(taskId);
        }
        await authorizeTaskForCall(runtime.call, runtime, 'get', taskRefFromRecord(record, scope));
        if (this.registry.isTaskExpired(record)) {
            throw taskExpired(taskId);
        }
        if (isTerminal(record.status)) {
            await authorizeTaskForCall(runtime.call, runtime, 'readResult', taskRefFromRecord(record, scope));
        }
        return toTaskView(record);
    }
    async getByIdempotencyKey(serviceOrKey, method, idempotencyKey) {
        const runtime = currentTaskRuntime();
        if (!runtime) {
            const key = idempotencyKey !== null && idempotencyKey !== void 0 ? idempotencyKey : serviceOrKey;
            const record = await this.registry.getByIdempotencyKey(key, currentTaskOwner());
            if (!record) {
                throw new errors_1.QrpcError({
                    code: errors_1.QrpcErrorCode.TASK_NOT_FOUND,
                    message: `Task for idempotency key '${key}' not found.`,
                    origin: 'remote',
                });
            }
            if (record.status === 'expired' || this.registry.isTaskExpired(record)) {
                throw taskExpired(record.taskId);
            }
            return toTaskView(record);
        }
        const scope = await resolveTaskScopeForCall(runtime.call, runtime);
        let record;
        if (method !== undefined && idempotencyKey !== undefined) {
            record = await this.registry.getByIdempotencyKeyScoped(scope, serviceOrKey, method, idempotencyKey);
        }
        else if (method === undefined && idempotencyKey === undefined) {
            const matches = await this.registry.findByIdempotencyKeyScoped(scope, serviceOrKey);
            if (matches.length > 1) {
                throw new errors_1.QrpcError({
                    code: errors_1.QrpcErrorCode.INVALID_REQUEST,
                    message: 'Ambiguous task lookup: specify service and method.',
                    origin: 'remote',
                });
            }
            record = matches[0];
        }
        else {
            throw new errors_1.QrpcError({
                code: errors_1.QrpcErrorCode.INVALID_REQUEST,
                message: 'Task lookup requires service, method and idempotency key.',
                origin: 'remote',
            });
        }
        if (!record) {
            throw new errors_1.QrpcError({
                code: errors_1.QrpcErrorCode.TASK_NOT_FOUND,
                message: `Task for idempotency key '${idempotencyKey !== null && idempotencyKey !== void 0 ? idempotencyKey : serviceOrKey}' not found.`,
                origin: 'remote',
            });
        }
        await authorizeTaskForCall(runtime.call, runtime, 'getByKey', taskRefFromRecord(record, scope));
        if (this.registry.isTaskExpired(record)) {
            throw taskExpired(record.taskId);
        }
        if (isTerminal(record.status)) {
            await authorizeTaskForCall(runtime.call, runtime, 'readResult', taskRefFromRecord(record, scope));
        }
        return toTaskView(record);
    }
    async cancel(taskId) {
        const runtime = currentTaskRuntime();
        if (!runtime) {
            return toTaskView(await this.registry.cancel(taskId, currentTaskOwner()));
        }
        const scope = await resolveTaskScopeForCall(runtime.call, runtime);
        const record = await this.registry.getScoped(scope, taskId);
        if (!record) {
            throw taskNotFound(taskId);
        }
        await authorizeTaskForCall(runtime.call, runtime, 'cancel', taskRefFromRecord(record, scope));
        if (this.registry.isTaskExpired(record)) {
            throw taskExpired(taskId);
        }
        await this.registry.requestCancelScoped(scope, taskId);
        return toTaskView((await this.registry.getScoped(scope, taskId)));
    }
    async requestCancel(taskId) {
        const runtime = currentTaskRuntime();
        if (!runtime) {
            return this.registry.requestCancel(taskId, currentTaskOwner());
        }
        const scope = await resolveTaskScopeForCall(runtime.call, runtime);
        const record = await this.registry.getScoped(scope, taskId);
        if (!record) {
            throw taskNotFound(taskId);
        }
        await authorizeTaskForCall(runtime.call, runtime, 'cancel', taskRefFromRecord(record, scope));
        if (this.registry.isTaskExpired(record)) {
            throw taskExpired(taskId);
        }
        return this.registry.requestCancelScoped(scope, taskId);
    }
    async wait(taskId, timeoutMs) {
        const runtime = currentTaskRuntime();
        if (!runtime) {
            const waited = await this.registry.wait(taskId, timeoutMs, currentTaskOwner());
            if (waited.status === 'expired' || this.registry.isTaskExpired(waited)) {
                throw taskExpired(taskId);
            }
            return toTaskView(waited);
        }
        const scope = await resolveTaskScopeForCall(runtime.call, runtime);
        const record = await this.registry.getScoped(scope, taskId);
        if (!record) {
            throw taskNotFound(taskId);
        }
        await authorizeTaskForCall(runtime.call, runtime, 'wait', taskRefFromRecord(record, scope));
        if (this.registry.isTaskExpired(record)) {
            throw taskExpired(taskId);
        }
        const waited = await this.registry.waitScoped(scope, taskId, timeoutMs, runtime.call.signal);
        if (this.registry.isTaskExpired(waited)) {
            await authorizeTaskForCall(runtime.call, runtime, 'readResult', taskRefFromRecord(waited, scope));
            throw taskExpired(taskId);
        }
        await authorizeTaskForCall(runtime.call, runtime, 'readResult', taskRefFromRecord(waited, scope));
        return toTaskView(waited);
    }
}
exports.QrpcTaskService = QrpcTaskService;
//# sourceMappingURL=tasks.js.map