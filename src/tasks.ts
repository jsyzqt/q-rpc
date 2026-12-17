import { QrpcCallContext, rpcRequest, rpcResponse } from './interfaces';
import { QrpcError, QrpcErrorCode, QrpcErrorInfo } from './errors';
import { getRpcCallContext } from './remote';
import { markCallReplayed } from './context';
import { getUniqueID } from './utils/random-id';

export const QRPC_TASK_SERVICE = '__qrpc_task';

export type QrpcTaskStatus =
    | 'queued'
    | 'running'
    | 'succeeded'
    | 'failed'
    | 'cancelled'
    | 'expired';

export interface QrpcTaskRecord {
    taskId: string;
    idempotencyKey?: string;
    service: string;
    method: string;
    status: QrpcTaskStatus;
    createdAt: number;
    updatedAt: number;
    expiresAt?: number;
    result?: any;
    error?: QrpcErrorInfo;
    meta?: Record<string, any>;
    owner?: string;
    /** Optional trusted resource identifier (e.g. device id). */
    resourceId?: string;
    /** Optional optimistic concurrency version used by the scoped store contract. */
    version?: number;
}

export interface QrpcTaskBeginResult {
    created: boolean;
    record: QrpcTaskRecord;
}

/** Versioned canonical argument digest. */
export interface QrpcTaskDigest {
    readonly version: number;
    readonly value: string;
}

export type QrpcScopedTaskBeginStatus = 'created' | 'existing' | 'conflict';

export interface QrpcScopedTaskBeginResult {
    readonly status: QrpcScopedTaskBeginStatus;
    readonly record?: QrpcTaskRecord;
    readonly digest?: QrpcTaskDigest;
}

export interface QrpcTaskUpdateCondition {
    readonly expectedVersion?: number;
    readonly expectedStatuses?: readonly QrpcTaskStatus[];
}

export interface QrpcTaskReservation {
    readonly records?: number;
    readonly resultBytes?: number;
}

/**
 * Frozen Phase 2 task store contract. Implementations must use composite
 * [scope, taskId] / [scope, service, method, key] indexes and atomic begin/CAS
 * updates. The Phase 1 QrpcTaskStore remains available for compatibility.
 */
export interface QrpcScopedTaskStore {
    begin(
        scope: string,
        record: QrpcTaskRecord,
        digest?: QrpcTaskDigest,
    ): Promise<QrpcScopedTaskBeginResult> | QrpcScopedTaskBeginResult;
    get(scope: string, taskId: string): Promise<QrpcTaskRecord | undefined> | QrpcTaskRecord | undefined;
    update(
        scope: string,
        taskId: string,
        condition: QrpcTaskUpdateCondition,
        patch: Partial<QrpcTaskRecord>,
    ): Promise<QrpcTaskRecord | undefined> | QrpcTaskRecord | undefined;
    findByIdempotency(
        scope: string,
        service: string,
        method: string,
        idempotencyKey: string,
    ): Promise<{ record: QrpcTaskRecord; digest?: QrpcTaskDigest } | undefined>
        | { record: QrpcTaskRecord; digest?: QrpcTaskDigest }
        | undefined;
    deleteResult(scope: string, taskId: string): Promise<void> | void;
    releaseIdempotency(
        scope: string,
        service: string,
        method: string,
        idempotencyKey: string,
    ): Promise<void> | void;
    purgeExpired(now?: number): Promise<void> | void;
    reserve?(reservation: QrpcTaskReservation): Promise<void> | void;
    release?(reservation: QrpcTaskReservation): Promise<void> | void;
}

/**
 * Storage abstraction for task records. Implementations may be in-memory or
 * external (Redis/DB) for multi-instance deployments. `begin` must be atomic
 * with respect to `idempotencyKey`/`taskId`.
 */
export interface QrpcTaskStore {
    begin(record: QrpcTaskRecord): Promise<QrpcTaskBeginResult> | QrpcTaskBeginResult;
    get(taskId: string): Promise<QrpcTaskRecord | undefined> | QrpcTaskRecord | undefined;
    update(taskId: string, patch: Partial<QrpcTaskRecord>): Promise<void> | void;
    delete(taskId: string): Promise<void> | void;
    findByIdempotencyKey?(key: string): Promise<QrpcTaskRecord | undefined> | QrpcTaskRecord | undefined;
    purgeExpired?(now?: number): Promise<void> | void;
}

/**
 * Pluggable id generation so multi-instance deployments can use a shared
 * generator (e.g. Redis INCR / UUID service) instead of the built-in one.
 */
export interface QrpcTaskIdGenerator {
    next(info: {
        service: string;
        method: string;
        idempotencyKey?: string;
        meta?: Record<string, any>;
    }): string | Promise<string>;
}

export class SequentialTaskIdGenerator implements QrpcTaskIdGenerator {
    public next(): string {
        return `task_${getUniqueID()}`;
    }
}

export class InMemoryTaskStore implements QrpcTaskStore {
    private readonly tasks = new Map<string, QrpcTaskRecord>();
    private readonly idempotency = new Map<string, string>();

    constructor(private readonly clock: () => number = () => Date.now()) { }

    public begin(record: QrpcTaskRecord): QrpcTaskBeginResult {
        if (this.tasks.has(record.taskId)) {
            return { created: false, record: this.tasks.get(record.taskId)! };
        }
        if (record.idempotencyKey) {
            const existingId = this.idempotency.get(record.idempotencyKey);
            if (existingId && this.tasks.has(existingId)) {
                return { created: false, record: this.tasks.get(existingId)! };
            }
        }
        this.tasks.set(record.taskId, record);
        if (record.idempotencyKey) {
            this.idempotency.set(record.idempotencyKey, record.taskId);
        }
        return { created: true, record };
    }

    public get(taskId: string): QrpcTaskRecord | undefined {
        return this.tasks.get(taskId);
    }

    public update(taskId: string, patch: Partial<QrpcTaskRecord>): void {
        const record = this.tasks.get(taskId);
        if (!record) {
            return;
        }
        Object.assign(record, patch, { updatedAt: this.clock() });
    }

    public delete(taskId: string): void {
        const record = this.tasks.get(taskId);
        this.tasks.delete(taskId);
        if (record?.idempotencyKey) {
            this.idempotency.delete(record.idempotencyKey);
        }
    }

    public findByIdempotencyKey(key: string): QrpcTaskRecord | undefined {
        const taskId = this.idempotency.get(key);
        return taskId ? this.tasks.get(taskId) : undefined;
    }

    public purgeExpired(now: number = this.clock()): void {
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

export interface QrpcTaskRegistryOptions {
    store?: QrpcTaskStore;
    idGenerator?: QrpcTaskIdGenerator;
    /** How long terminal task records are retained for status/replay. Default 5 min. */
    taskTtlMs?: number;
    /** Max time to wait for an existing running task. Default 30s. */
    defaultWaitTimeoutMs?: number;
    /** Poll interval while waiting on external stores. Default 25ms. */
    pollIntervalMs?: number;
    /** Injectable clock for TTL/expiry behavior. Defaults to Date.now. */
    clock?: () => number;
}

const isTerminal = (status: QrpcTaskStatus): boolean => {
    return status === 'succeeded'
        || status === 'failed'
        || status === 'cancelled'
        || status === 'expired';
};

const delay = (ms: number) => new Promise<void>(resolve => {
    setTimeout(resolve, ms);
});

/**
 * At-least-once task execution with idempotent replay. Wrap every dispatched
 * call through this registry when task/idempotency semantics are requested.
 */
export class QrpcTaskRegistry {
    private readonly store: QrpcTaskStore;
    private readonly idGenerator: QrpcTaskIdGenerator;
    private readonly taskTtlMs: number;
    private readonly defaultWaitTimeoutMs: number;
    private readonly pollIntervalMs: number;
    private readonly clock: () => number;
    private readonly inflight = new Map<string, { controller: AbortController }>();

    constructor(options: QrpcTaskRegistryOptions = {}) {
        this.clock = options.clock ?? (() => Date.now());
        this.store = options.store ?? new InMemoryTaskStore(this.clock);
        this.idGenerator = options.idGenerator ?? new SequentialTaskIdGenerator();
        this.taskTtlMs = options.taskTtlMs ?? 5 * 60 * 1000;
        this.defaultWaitTimeoutMs = options.defaultWaitTimeoutMs ?? 30000;
        this.pollIntervalMs = options.pollIntervalMs ?? 25;
    }

    private now(): number {
        return this.clock();
    }

    public get taskStore(): QrpcTaskStore {
        return this.store;
    }

    public async execute(
        request: rpcRequest,
        call: QrpcCallContext,
        executor: () => Promise<rpcResponse>,
    ): Promise<rpcResponse> {
        const now = this.now();
        const idempotencyKey = call.idempotencyKey;
        // Never derive ownership from client-controlled metadata.
        const owner = call.user?.id;

        let existing: QrpcTaskRecord | undefined;
        if (idempotencyKey && this.store.findByIdempotencyKey) {
            existing = await this.store.findByIdempotencyKey(idempotencyKey);
        } else if (call.taskId) {
            existing = await this.store.get(call.taskId);
        }

        if (existing) {
            call.taskId = existing.taskId;
            markCallReplayed(call);
            return this.replayOrWait(existing, call);
        }

        const taskId = call.taskId
            ?? await this.idGenerator.next({
                service: call.service,
                method: call.method,
                idempotencyKey,
                meta: call.meta,
            });

        const record: QrpcTaskRecord = {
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
            markCallReplayed(call);
            return this.replayOrWait(begun.record, call);
        }

        call.taskId = record.taskId;

        const controller = new AbortController();
        this.inflight.set(record.taskId, { controller });
        const externalSignal = call.signal;
        if (externalSignal) {
            if (externalSignal.aborted) {
                controller.abort();
            } else {
                externalSignal.addEventListener('abort', () => controller.abort());
            }
        }
        call.signal = controller.signal;

        try {
            await this.store.update(record.taskId, { status: 'running' });

            const response = await executor();

            if (controller.signal.aborted) {
                const error: QrpcErrorInfo = {
                    code: QrpcErrorCode.CANCELLED,
                    message: 'Task cancelled.',
                    origin: 'remote',
                };
                await this.finish(record.taskId, 'cancelled', { error });
                return { isErr: true, error };
            }

            if (response.isErr) {
                await this.finish(record.taskId, 'failed', { error: response.error });
            } else {
                await this.finish(record.taskId, 'succeeded', { result: response.remoteReturned });
            }
            return response;
        } catch (e) {
            const error: QrpcErrorInfo = e instanceof QrpcError
                ? e.toInfo()
                : {
                    code: QrpcErrorCode.INTERNAL_ERROR,
                    message: (e as Error)?.message ?? 'Task failed.',
                    origin: 'remote',
                };
            await this.finish(record.taskId, 'failed', { error });
            return { isErr: true, error };
        } finally {
            this.inflight.delete(record.taskId);
            if (this.store.purgeExpired) {
                await this.store.purgeExpired();
            }
        }
    }

    private async replayOrWait(record: QrpcTaskRecord, call: QrpcCallContext): Promise<rpcResponse> {
        if (record.status === 'succeeded') {
            return { isErr: false, remoteReturned: record.result };
        }
        if (record.status === 'failed') {
            return { isErr: true, error: record.error };
        }
        if (record.status === 'cancelled' || record.status === 'expired') {
            return {
                isErr: true,
                error: record.error ?? {
                    code: record.status === 'expired' ? QrpcErrorCode.TASK_EXPIRED : QrpcErrorCode.CANCELLED,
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
                error: waited.error ?? {
                    code: QrpcErrorCode.INTERNAL_ERROR,
                    message: `Task ${waited.status}.`,
                    origin: 'remote',
                },
            };
    }

    private waitTimeout(call: QrpcCallContext): number {
        if (call.deadline !== undefined) {
            return Math.max(1, call.deadline - this.now());
        }
        return this.defaultWaitTimeoutMs;
    }

    private async finish(
        taskId: string,
        status: QrpcTaskStatus,
        patch: Partial<QrpcTaskRecord>,
    ): Promise<void> {
        await this.store.update(taskId, {
            status,
            expiresAt: this.now() + this.taskTtlMs,
            ...patch,
        });
    }

    public async get(taskId: string, owner?: string): Promise<QrpcTaskRecord | undefined> {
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

    public async getByIdempotencyKey(key: string, owner?: string): Promise<QrpcTaskRecord | undefined> {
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

    public async cancel(taskId: string, owner?: string): Promise<QrpcTaskRecord> {
        const record = await this.get(taskId, owner);
        if (!record) {
            throw new QrpcError({
                code: QrpcErrorCode.TASK_NOT_FOUND,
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

        const error: QrpcErrorInfo = {
            code: QrpcErrorCode.CANCELLED,
            message: 'Task cancelled.',
            origin: 'remote',
        };
        await this.finish(taskId, 'cancelled', { error });
        return (await this.store.get(taskId))!;
    }

    public async wait(taskId: string, timeoutMs?: number): Promise<QrpcTaskRecord> {
        const waitMs = timeoutMs ?? this.defaultWaitTimeoutMs;
        const deadline = this.now() + waitMs;

        while (true) {
            if (this.store.purgeExpired) {
                await this.store.purgeExpired();
            }
            const record = await this.store.get(taskId);
            if (!record) {
                throw new QrpcError({
                    code: QrpcErrorCode.TASK_NOT_FOUND,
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
                throw new QrpcError({
                    code: QrpcErrorCode.TIMEOUT,
                    message: `Task '${taskId}' wait timeout after ${waitMs}ms.`,
                    origin: 'remote',
                });
            }
            await delay(this.pollIntervalMs);
        }
    }

    private checkOwner(record: QrpcTaskRecord, owner?: string): void {
        if (record.owner !== undefined && owner !== undefined && record.owner !== owner) {
            throw new QrpcError({
                code: QrpcErrorCode.FORBIDDEN,
                message: 'Task does not belong to this caller.',
                origin: 'remote',
            });
        }
    }
}

const currentTaskOwner = (): string | undefined => {
    const call = getRpcCallContext();
    return call?.user?.id;
};

/** Built-in task service, register it under {@link QRPC_TASK_SERVICE}. */
export class QrpcTaskService {
    constructor(private readonly registry: QrpcTaskRegistry) { }

    async get(taskId: string): Promise<QrpcTaskRecord> {
        const record = await this.registry.get(taskId, currentTaskOwner());
        if (!record) {
            throw new QrpcError({
                code: QrpcErrorCode.TASK_NOT_FOUND,
                message: `Task '${taskId}' not found.`,
                origin: 'remote',
            });
        }
        return record;
    }

    async getByIdempotencyKey(idempotencyKey: string): Promise<QrpcTaskRecord> {
        const record = await this.registry.getByIdempotencyKey(idempotencyKey, currentTaskOwner());
        if (!record) {
            throw new QrpcError({
                code: QrpcErrorCode.TASK_NOT_FOUND,
                message: `Task for idempotency key '${idempotencyKey}' not found.`,
                origin: 'remote',
            });
        }
        return record;
    }

    async cancel(taskId: string): Promise<QrpcTaskRecord> {
        return this.registry.cancel(taskId, currentTaskOwner());
    }

    async wait(taskId: string, timeoutMs?: number): Promise<QrpcTaskRecord> {
        return this.registry.wait(taskId, timeoutMs);
    }
}
