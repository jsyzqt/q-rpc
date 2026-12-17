"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.QrpcTaskService = exports.QrpcTaskRegistry = exports.InMemoryTaskStore = exports.SequentialTaskIdGenerator = exports.QRPC_TASK_SERVICE = void 0;
const errors_1 = require("./errors");
const remote_1 = require("./remote");
const context_1 = require("./context");
const random_id_1 = require("./utils/random-id");
const taskDigest_1 = require("./utils/taskDigest");
const policy_1 = require("./policy");
exports.QRPC_TASK_SERVICE = '__qrpc_task';
class SequentialTaskIdGenerator {
    next() {
        return `task_${(0, random_id_1.getUniqueID)()}`;
    }
}
exports.SequentialTaskIdGenerator = SequentialTaskIdGenerator;
const encodeTuple = (parts) => {
    return parts.map(part => `${part.length}:${part}`).join('|');
};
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
                return { status: 'existing', record: existing, digest: existing.digest };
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
        if (record === null || record === void 0 ? void 0 : record.idempotencyKey) {
            this.idempotency.delete(record.idempotencyKey);
        }
    }
    findByIdempotencyKey(key) {
        const taskId = this.idempotency.get(key);
        return taskId ? this.tasks.get(taskId) : undefined;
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
        return { record, digest: record.digest };
    }
    findByIdempotencyByKey(scope, idempotencyKey) {
        const matches = [];
        const scopeTasks = this.scopedTasks.get(scope);
        if (!scopeTasks) {
            return matches;
        }
        for (const record of scopeTasks.values()) {
            if (record.idempotencyKey === idempotencyKey) {
                matches.push({ record, digest: record.digest });
            }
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
        delete record.result;
        record.updatedAt = this.clock();
        record.version = ((_b = record.version) !== null && _b !== void 0 ? _b : 0) + 1;
    }
    releaseIdempotency(scope, service, method, idempotencyKey) {
        const key = encodeTuple([scope, service, method, idempotencyKey]);
        this.scopedIdempotency.delete(key);
    }
    purgeExpired(now = this.clock()) {
        var _a;
        for (const [taskId, record] of this.tasks) {
            if (record.expiresAt !== undefined && record.expiresAt <= now) {
                this.tasks.delete(taskId);
                if (record.idempotencyKey) {
                    this.idempotency.delete(record.idempotencyKey);
                }
            }
        }
        for (const [scope, scopeTasks] of this.scopedTasks) {
            for (const [taskId, record] of scopeTasks) {
                if (record.expiresAt !== undefined && record.expiresAt <= now) {
                    scopeTasks.delete(taskId);
                }
            }
            if (scopeTasks.size === 0) {
                this.scopedTasks.delete(scope);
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
        || status === 'expired';
};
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
        var _a, _b, _c, _d, _e, _f, _g;
        this.inflight = new Map();
        this.clock = (_a = options.clock) !== null && _a !== void 0 ? _a : (() => Date.now());
        const defaultStore = new InMemoryTaskStore(this.clock);
        this.store = (_b = options.store) !== null && _b !== void 0 ? _b : defaultStore;
        this.scopedStore = (_c = options.scopedStore) !== null && _c !== void 0 ? _c : (hasScopedStoreMethods(this.store) ? this.store : undefined);
        this.idGenerator = (_d = options.idGenerator) !== null && _d !== void 0 ? _d : new SequentialTaskIdGenerator();
        this.taskTtlMs = (_e = options.taskTtlMs) !== null && _e !== void 0 ? _e : 5 * 60 * 1000;
        this.defaultWaitTimeoutMs = (_f = options.defaultWaitTimeoutMs) !== null && _f !== void 0 ? _f : 30000;
        this.pollIntervalMs = (_g = options.pollIntervalMs) !== null && _g !== void 0 ? _g : 25;
    }
    now() {
        return this.clock();
    }
    get taskStore() {
        return this.store;
    }
    get scopedTaskStore() {
        return this.scopedStore;
    }
    isTaskExpired(record) {
        return record.expiresAt !== undefined && record.expiresAt <= this.now();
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
        var _b, _c;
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
            (0, context_1.markCallReplayed)(call);
            return this.replayOrWait(begun.record, call);
        }
        call.taskId = record.taskId;
        const controller = new AbortController();
        this.inflight.set(record.taskId, { controller });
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
        try {
            await this.store.update(record.taskId, { status: 'running' });
            const response = await executor();
            if (controller.signal.aborted) {
                const error = {
                    code: errors_1.QrpcErrorCode.CANCELLED,
                    message: 'Task cancelled.',
                    origin: 'remote',
                };
                await this.finish(record.taskId, 'cancelled', { error });
                return { isErr: true, error };
            }
            if (response.isErr) {
                await this.finish(record.taskId, 'failed', { error: response.error });
            }
            else {
                await this.finish(record.taskId, 'succeeded', { result: response.remoteReturned });
            }
            return response;
        }
        catch (e) {
            const error = e instanceof errors_1.QrpcError
                ? e.toInfo()
                : {
                    code: errors_1.QrpcErrorCode.INTERNAL_ERROR,
                    message: (_c = e === null || e === void 0 ? void 0 : e.message) !== null && _c !== void 0 ? _c : 'Task failed.',
                    origin: 'remote',
                };
            await this.finish(record.taskId, 'failed', { error });
            return { isErr: true, error };
        }
        finally {
            this.inflight.delete(record.taskId);
            if (this.store.purgeExpired) {
                await this.store.purgeExpired();
            }
        }
    }
    async executeScoped(request, call, executor, runtime) {
        var _a;
        var _b, _c, _d, _e, _f, _g, _h, _j, _k;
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
        const digest = await (0, taskDigest_1.computeTaskDigest)((_c = (_b = call.args) !== null && _b !== void 0 ? _b : request.args) !== null && _c !== void 0 ? _c : []);
        const callService = call.service;
        const callMethod = call.method;
        const clientTaskId = call.taskId;
        let keyBundle;
        let taskRecord;
        if (idempotencyKey !== undefined) {
            keyBundle = await scoped.findByIdempotency(scope, callService, callMethod, idempotencyKey);
        }
        if (clientTaskId !== undefined) {
            taskRecord = await scoped.get(scope, clientTaskId);
        }
        let candidate;
        let conflictAfterAuth = false;
        if (idempotencyKey !== undefined && clientTaskId !== undefined) {
            if (keyBundle && taskRecord) {
                candidate = { record: keyBundle.record, digest: (_d = keyBundle.digest) !== null && _d !== void 0 ? _d : keyBundle.record.digest };
                conflictAfterAuth = keyBundle.record.taskId !== taskRecord.taskId;
            }
            else if (keyBundle) {
                candidate = { record: keyBundle.record, digest: (_e = keyBundle.digest) !== null && _e !== void 0 ? _e : keyBundle.record.digest };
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
                candidate = { record: keyBundle.record, digest: (_f = keyBundle.digest) !== null && _f !== void 0 ? _f : keyBundle.record.digest };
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
            if (!(0, taskDigest_1.taskDigestsEqual)((_g = candidate.digest) !== null && _g !== void 0 ? _g : record.digest, digest)) {
                throw idempotencyConflict();
            }
            if (this.isTaskExpired(record)) {
                throw taskExpired(record.taskId);
            }
            call.taskId = record.taskId;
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
        const begun = await scoped.begin(scope, record, digest);
        if (begun.status !== 'created') {
            const existing = begun.record;
            if (!existing) {
                throw idempotencyConflict();
            }
            await authorizeTaskForCall(call, runtime, 'replay', taskRefFromRecord(existing, scope));
            if (begun.status === 'conflict'
                || existing.service !== callService
                || existing.method !== callMethod
                || !(0, taskDigest_1.taskDigestsEqual)((_h = begun.digest) !== null && _h !== void 0 ? _h : existing.digest, digest)) {
                throw idempotencyConflict();
            }
            if (this.isTaskExpired(existing)) {
                throw taskExpired(existing.taskId);
            }
            call.taskId = existing.taskId;
            (0, context_1.markCallReplayed)(call);
            return this.replayOrWaitScoped(scope, existing, call, runtime);
        }
        const created = (_j = begun.record) !== null && _j !== void 0 ? _j : record;
        call.taskId = created.taskId;
        const controller = new AbortController();
        const key = this.inflightKey(scope, created.taskId);
        this.inflight.set(key, { controller });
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
        let current = created;
        try {
            const running = await scoped.update(scope, created.taskId, { expectedVersion: current.version, expectedStatuses: ['queued'] }, { status: 'running' });
            if (running) {
                current = running;
            }
            const response = await executor();
            if (controller.signal.aborted) {
                const error = {
                    code: errors_1.QrpcErrorCode.CANCELLED,
                    message: 'Task cancelled.',
                    origin: 'remote',
                };
                await this.finishScoped(scope, created.taskId, current.version, 'cancelled', { error });
                return { isErr: true, error };
            }
            if (response.isErr) {
                await this.finishScoped(scope, created.taskId, current.version, 'failed', { error: response.error });
            }
            else {
                await this.finishScoped(scope, created.taskId, current.version, 'succeeded', { result: response.remoteReturned });
            }
            return response;
        }
        catch (e) {
            const error = e instanceof errors_1.QrpcError
                ? e.toInfo()
                : {
                    code: errors_1.QrpcErrorCode.INTERNAL_ERROR,
                    message: (_k = e === null || e === void 0 ? void 0 : e.message) !== null && _k !== void 0 ? _k : 'Task failed.',
                    origin: 'remote',
                };
            await this.finishScoped(scope, created.taskId, current.version, 'failed', { error });
            return { isErr: true, error };
        }
        finally {
            this.inflight.delete(key);
            if (scoped.purgeExpired) {
                await scoped.purgeExpired(this.now());
            }
        }
    }
    async replayOrWait(record, call) {
        var _a, _b;
        if (record.status === 'succeeded') {
            return { isErr: false, remoteReturned: record.result };
        }
        if (record.status === 'failed') {
            return { isErr: true, error: record.error };
        }
        if (record.status === 'cancelled' || record.status === 'expired') {
            return {
                isErr: true,
                error: (_a = record.error) !== null && _a !== void 0 ? _a : {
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
                error: (_b = waited.error) !== null && _b !== void 0 ? _b : {
                    code: errors_1.QrpcErrorCode.INTERNAL_ERROR,
                    message: `Task ${waited.status}.`,
                    origin: 'remote',
                },
            };
    }
    async replayOrWaitScoped(scope, record, call, runtime) {
        const toTerminalResponse = async (resultRecord) => {
            var _a, _b;
            await authorizeTaskForCall(call, runtime, 'readResult', taskRefFromRecord(resultRecord, scope));
            if (resultRecord.status === 'succeeded') {
                return { isErr: false, remoteReturned: resultRecord.result };
            }
            if (resultRecord.status === 'failed') {
                return { isErr: true, error: resultRecord.error };
            }
            if (resultRecord.status === 'cancelled' || resultRecord.status === 'expired') {
                return {
                    isErr: true,
                    error: (_a = resultRecord.error) !== null && _a !== void 0 ? _a : {
                        code: resultRecord.status === 'expired' ? errors_1.QrpcErrorCode.TASK_EXPIRED : errors_1.QrpcErrorCode.CANCELLED,
                        message: `Task ${resultRecord.status}.`,
                        origin: 'remote',
                    },
                };
            }
            return {
                isErr: true,
                error: (_b = resultRecord.error) !== null && _b !== void 0 ? _b : {
                    code: errors_1.QrpcErrorCode.INTERNAL_ERROR,
                    message: `Task ${resultRecord.status}.`,
                    origin: 'remote',
                },
            };
        };
        if (isTerminal(record.status)) {
            return toTerminalResponse(record);
        }
        const waited = await this.waitScoped(scope, record.taskId, this.waitTimeout(call));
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
        await this.store.update(taskId, {
            status,
            expiresAt: this.now() + this.taskTtlMs,
            ...patch,
        });
    }
    async finishScoped(scope, taskId, expectedVersion, status, patch) {
        const scoped = this.scopedStore;
        return scoped.update(scope, taskId, { expectedVersion }, {
            status,
            expiresAt: this.now() + this.taskTtlMs,
            ...patch,
        });
    }
    async get(taskId, owner) {
        if (this.store.purgeExpired) {
            await this.store.purgeExpired();
        }
        const record = await this.store.get(taskId);
        if (!record) {
            return undefined;
        }
        this.checkOwner(record, owner);
        if (record.expiresAt !== undefined && record.expiresAt <= this.now()) {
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
    async cancelScoped(scope, taskId) {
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
        if (isTerminal(record.status)) {
            return record;
        }
        const inflight = this.inflight.get(this.inflightKey(scope, taskId));
        if (inflight) {
            inflight.controller.abort();
        }
        const error = {
            code: errors_1.QrpcErrorCode.CANCELLED,
            message: 'Task cancelled.',
            origin: 'remote',
        };
        const updated = await scoped.update(scope, taskId, { expectedVersion: record.version, expectedStatuses: ['queued', 'running'] }, {
            status: 'cancelled',
            expiresAt: this.now() + this.taskTtlMs,
            error,
        });
        return updated !== null && updated !== void 0 ? updated : (await scoped.get(scope, taskId));
    }
    async wait(taskId, timeoutMs, owner) {
        const waitMs = timeoutMs !== null && timeoutMs !== void 0 ? timeoutMs : this.defaultWaitTimeoutMs;
        const deadline = this.now() + waitMs;
        while (true) {
            if (this.store.purgeExpired) {
                await this.store.purgeExpired();
            }
            const record = await this.store.get(taskId);
            if (!record) {
                throw taskNotFound(taskId);
            }
            this.checkOwner(record, owner);
            if (record.expiresAt !== undefined && record.expiresAt <= this.now()) {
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
    async waitScoped(scope, taskId, timeoutMs) {
        const scoped = this.scopedStore;
        if (!scoped) {
            throw new errors_1.QrpcError({
                code: errors_1.QrpcErrorCode.INTERNAL_ERROR,
                message: 'Scoped task store is required in protected mode.',
                origin: 'remote',
            });
        }
        const waitMs = timeoutMs !== null && timeoutMs !== void 0 ? timeoutMs : this.defaultWaitTimeoutMs;
        const deadline = this.now() + waitMs;
        while (true) {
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
        return toTaskView(await this.registry.cancelScoped(scope, taskId));
    }
    async wait(taskId, timeoutMs) {
        const runtime = currentTaskRuntime();
        if (!runtime) {
            return toTaskView(await this.registry.wait(taskId, timeoutMs, currentTaskOwner()));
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
        const waited = await this.registry.waitScoped(scope, taskId, timeoutMs);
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