"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.QrpcTaskService = exports.QrpcTaskRegistry = exports.InMemoryTaskStore = exports.SequentialTaskIdGenerator = exports.QRPC_TASK_SERVICE = void 0;
const errors_1 = require("./errors");
const remote_1 = require("./remote");
const context_1 = require("./context");
const random_id_1 = require("./utils/random-id");
exports.QRPC_TASK_SERVICE = '__qrpc_task';
class SequentialTaskIdGenerator {
    next() {
        return `task_${(0, random_id_1.getUniqueID)()}`;
    }
}
exports.SequentialTaskIdGenerator = SequentialTaskIdGenerator;
class InMemoryTaskStore {
    constructor(clock = () => Date.now()) {
        this.clock = clock;
        this.tasks = new Map();
        this.idempotency = new Map();
    }
    begin(record) {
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
    get(taskId) {
        return this.tasks.get(taskId);
    }
    update(taskId, patch) {
        const record = this.tasks.get(taskId);
        if (!record) {
            return;
        }
        Object.assign(record, patch, { updatedAt: this.clock() });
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
    purgeExpired(now = this.clock()) {
        for (const [taskId, record] of this.tasks) {
            if (record.expiresAt !== undefined && record.expiresAt <= now) {
                this.tasks.delete(taskId);
                if (record.idempotencyKey) {
                    this.idempotency.delete(record.idempotencyKey);
                }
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
/**
 * At-least-once task execution with idempotent replay. Wrap every dispatched
 * call through this registry when task/idempotency semantics are requested.
 */
class QrpcTaskRegistry {
    constructor(options = {}) {
        var _a, _b, _c, _d, _e, _f;
        this.inflight = new Map();
        this.clock = (_a = options.clock) !== null && _a !== void 0 ? _a : (() => Date.now());
        this.store = (_b = options.store) !== null && _b !== void 0 ? _b : new InMemoryTaskStore(this.clock);
        this.idGenerator = (_c = options.idGenerator) !== null && _c !== void 0 ? _c : new SequentialTaskIdGenerator();
        this.taskTtlMs = (_d = options.taskTtlMs) !== null && _d !== void 0 ? _d : 5 * 60 * 1000;
        this.defaultWaitTimeoutMs = (_e = options.defaultWaitTimeoutMs) !== null && _e !== void 0 ? _e : 30000;
        this.pollIntervalMs = (_f = options.pollIntervalMs) !== null && _f !== void 0 ? _f : 25;
    }
    now() {
        return this.clock();
    }
    get taskStore() {
        return this.store;
    }
    async execute(request, call, executor) {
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
    async cancel(taskId, owner) {
        const record = await this.get(taskId, owner);
        if (!record) {
            throw new errors_1.QrpcError({
                code: errors_1.QrpcErrorCode.TASK_NOT_FOUND,
                message: `Task '${taskId}' not found.`,
                origin: 'remote',
            });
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
    async wait(taskId, timeoutMs) {
        const waitMs = timeoutMs !== null && timeoutMs !== void 0 ? timeoutMs : this.defaultWaitTimeoutMs;
        const deadline = this.now() + waitMs;
        while (true) {
            if (this.store.purgeExpired) {
                await this.store.purgeExpired();
            }
            const record = await this.store.get(taskId);
            if (!record) {
                throw new errors_1.QrpcError({
                    code: errors_1.QrpcErrorCode.TASK_NOT_FOUND,
                    message: `Task '${taskId}' not found.`,
                    origin: 'remote',
                });
            }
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
        const record = await this.registry.get(taskId, currentTaskOwner());
        if (!record) {
            throw new errors_1.QrpcError({
                code: errors_1.QrpcErrorCode.TASK_NOT_FOUND,
                message: `Task '${taskId}' not found.`,
                origin: 'remote',
            });
        }
        return record;
    }
    async getByIdempotencyKey(idempotencyKey) {
        const record = await this.registry.getByIdempotencyKey(idempotencyKey, currentTaskOwner());
        if (!record) {
            throw new errors_1.QrpcError({
                code: errors_1.QrpcErrorCode.TASK_NOT_FOUND,
                message: `Task for idempotency key '${idempotencyKey}' not found.`,
                origin: 'remote',
            });
        }
        return record;
    }
    async cancel(taskId) {
        return this.registry.cancel(taskId, currentTaskOwner());
    }
    async wait(taskId, timeoutMs) {
        return this.registry.wait(taskId, timeoutMs);
    }
}
exports.QrpcTaskService = QrpcTaskService;
//# sourceMappingURL=tasks.js.map