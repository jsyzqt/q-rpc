import { QrpcAbortSignalLike, QrpcCallContext, rpcRequest, rpcResponse } from './interfaces';
import { QrpcError, QrpcErrorCode, QrpcErrorInfo } from './errors';
import { getRpcCallContext } from './remote';
import { getCallPolicyRuntime, markCallReplayed } from './context';
import { getUniqueID } from './utils/random-id';
import { computeTaskDigest, taskDigestsEqual } from './utils/taskDigest';
import {
    DEFAULT_POLICY_TIMEOUT_MS,
    TaskPolicy,
    TaskRef,
    buildPolicyCall,
    runPolicyHook,
} from './policy';

export const QRPC_TASK_SERVICE = '__qrpc_task';

export type QrpcTaskStatus =
    | 'queued'
    | 'running'
    | 'cancelling'
    | 'succeeded'
    | 'failed'
    | 'cancelled'
    | 'unknown'
    | 'expired';

export interface QrpcTaskRecord {
    taskId: string;
    idempotencyKey?: string;
    service: string;
    method: string;
    status: QrpcTaskStatus;
    createdAt: number;
    updatedAt: number;
    /** Legacy compatibility expiry (equals resultExpiresAt for scoped terminal tasks). */
    expiresAt?: number;
    /** When the result/error body expires and reads return TASK_EXPIRED. */
    resultExpiresAt?: number;
    /** When the idempotency index entry is released. */
    idempotencyExpiresAt?: number;
    /** Time the task entered cancelling (for audit/state machine). */
    cancelRequestedAt?: number;
    /** Time cancellation was confirmed and the task entered cancelled. */
    cancelledAt?: number;
    result?: any;
    error?: QrpcErrorInfo;
    meta?: Record<string, any>;
    owner?: string;
    /** Optional trusted resource identifier (e.g. device id). */
    resourceId?: string;
    /** Optional optimistic concurrency version used by the scoped store contract. */
    version?: number;
    /** Versioned argument digest (internal; removed from public task DTOs). */
    digest?: QrpcTaskDigest;
}

/** Thrown by a business executor when device/operation state cannot be confirmed. */
export class QrpcTaskUnknownError extends QrpcError {
    constructor(message: string = 'Task outcome is unknown.') {
        super({
            code: QrpcErrorCode.TASK_STATE_UNKNOWN,
            message,
            origin: 'remote',
        });
        this.name = 'QrpcTaskUnknownError';
    }
}

export interface QrpcTaskCancelResult {
    readonly accepted: boolean;
    readonly taskId: string;
    readonly status: QrpcTaskStatus;
}

export interface QrpcTaskUnknownResolution {
    readonly status: 'succeeded' | 'failed' | 'cancelled';
    readonly result?: any;
    readonly error?: QrpcErrorInfo;
}

/** Public, sanitized task representation returned by the built-in task service. */
export interface QrpcTaskView {
    taskId: string;
    service: string;
    method: string;
    status: QrpcTaskStatus;
    createdAt: number;
    updatedAt: number;
    expiresAt?: number;
    resultExpiresAt?: number;
    idempotencyExpiresAt?: number;
    cancelRequestedAt?: number;
    cancelledAt?: number;
    resourceId?: string;
    result?: any;
    error?: QrpcErrorInfo;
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

export interface QrpcTaskIdempotencyMatch {
    readonly record: QrpcTaskRecord;
    readonly digest?: QrpcTaskDigest;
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
    ): Promise<QrpcTaskIdempotencyMatch | undefined> | QrpcTaskIdempotencyMatch | undefined;
    findByIdempotencyByKey?(
        scope: string,
        idempotencyKey: string,
    ): Promise<QrpcTaskIdempotencyMatch[]> | QrpcTaskIdempotencyMatch[];
    deleteResult(scope: string, taskId: string): Promise<void> | void;
    /**
     * Release an idempotency index entry. When `expectedTaskId` is provided,
     * implementations must atomically delete only if the index still points to
     * that task; callers should always pass it when cleaning up a task record.
     */
    releaseIdempotency(
        scope: string,
        service: string,
        method: string,
        idempotencyKey: string,
        expectedTaskId?: string,
    ): Promise<void> | void;
    purgeExpired(now?: number): Promise<void> | void;
    reserve?(reservation: QrpcTaskReservation): Promise<void> | void;
    release?(reservation: QrpcTaskReservation): Promise<void> | void;
    stats?(): { records: number; resultBytes: number };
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

const encodeTuple = (parts: readonly string[]): string => {
    return parts.map(part => `${part.length}:${part}`).join('|');
};

const releaseLegacyIdempotency = (
    index: Map<string, string>,
    key: string,
    expectedTaskId: string,
): boolean => {
    if (index.get(key) !== expectedTaskId) {
        return false;
    }
    return index.delete(key);
};

const resultDeadlineOf = (record: QrpcTaskRecord): number | undefined => {
    return record.resultExpiresAt ?? record.expiresAt;
};

const idempotencyDeadlineOf = (record: QrpcTaskRecord): number | undefined => {
    return record.idempotencyExpiresAt ?? record.expiresAt;
};

/** Rough deterministic byte estimate used for result quota accounting. */
export const estimateTaskResultBytes = (value: any, seen?: WeakSet<object>, depth = 0): number => {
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
    const active = seen ?? new WeakSet<object>();
    if (active.has(value)) {
        return 8;
    }
    active.add(value);
    try {
        if (Array.isArray(value)) {
            let total = 2;
            for (const item of value) {
                total += estimateTaskResultBytes(item, active, depth + 1) + 1;
            }
            return total;
        }
        if (value instanceof Map) {
            let total = 2;
            for (const [key, item] of value.entries()) {
                total += estimateTaskResultBytes(key, active, depth + 1)
                    + estimateTaskResultBytes(item, active, depth + 1) + 2;
            }
            return total;
        }
        if (value instanceof Set) {
            let total = 2;
            for (const item of value.values()) {
                total += estimateTaskResultBytes(item, active, depth + 1) + 1;
            }
            return total;
        }
        let total = 2;
        for (const key of Object.keys(value)) {
            total += key.length + estimateTaskResultBytes(value[key], active, depth + 1) + 3;
        }
        return total;
    } finally {
        active.delete(value);
    }
};

const hasScopedStoreMethods = (value: any): value is QrpcScopedTaskStore => {
    return !!value
        && typeof value.begin === 'function'
        && typeof value.get === 'function'
        && typeof value.update === 'function'
        && typeof value.findByIdempotency === 'function'
        && typeof value.deleteResult === 'function'
        && typeof value.releaseIdempotency === 'function';
};

export class InMemoryTaskStore implements QrpcTaskStore, QrpcScopedTaskStore {
    // Phase 1 legacy storage (unscoped), kept for backwards compatibility.
    private readonly tasks = new Map<string, QrpcTaskRecord>();
    private readonly idempotency = new Map<string, string>();

    // Phase 2 scoped storage with independent idempotency index and digests.
    private readonly scopedTasks = new Map<string, Map<string, QrpcTaskRecord>>();
    private readonly scopedIdempotency = new Map<string, { scope: string; taskId: string }>();

    constructor(private readonly clock: () => number = () => Date.now()) { }

    public begin(record: QrpcTaskRecord): QrpcTaskBeginResult;
    public begin(scope: string, record: QrpcTaskRecord, digest?: QrpcTaskDigest): QrpcScopedTaskBeginResult;
    public begin(
        recordOrScope: QrpcTaskRecord | string,
        maybeRecord?: QrpcTaskRecord,
        digest?: QrpcTaskDigest,
    ): QrpcTaskBeginResult | QrpcScopedTaskBeginResult {
        if (typeof recordOrScope !== 'string') {
            const record = recordOrScope;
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

        const scope = recordOrScope;
        const input = maybeRecord!;
        let scopeTasks = this.scopedTasks.get(scope);
        if (scopeTasks?.has(input.taskId)) {
            const existing = scopeTasks.get(input.taskId)!;
            return { status: 'existing', record: existing, digest: existing.digest };
        }
        if (input.idempotencyKey !== undefined) {
            const key = encodeTuple([scope, input.service, input.method, input.idempotencyKey]);
            const existingEntry = this.scopedIdempotency.get(key);
            const existing = existingEntry
                ? this.scopedTasks.get(existingEntry.scope)?.get(existingEntry.taskId)
                : undefined;
            if (existing) {
                const idemDeadline = idempotencyDeadlineOf(existing);
                if (idemDeadline !== undefined && idemDeadline <= this.clock()) {
                    this.scopedIdempotency.delete(key);
                } else {
                    return { status: 'existing', record: existing, digest: existing.digest };
                }
            } else if (existingEntry) {
                this.scopedIdempotency.delete(key);
            }
        }
        if (!scopeTasks) {
            scopeTasks = new Map<string, QrpcTaskRecord>();
            this.scopedTasks.set(scope, scopeTasks);
        }
        const stored: QrpcTaskRecord = {
            ...input,
            version: input.version ?? 1,
            digest: digest ?? input.digest,
        };
        scopeTasks.set(stored.taskId, stored);
        if (stored.idempotencyKey !== undefined) {
            const key = encodeTuple([scope, stored.service, stored.method, stored.idempotencyKey]);
            this.scopedIdempotency.set(key, { scope, taskId: stored.taskId });
        }
        return { status: 'created', record: stored, digest: stored.digest };
    }

    public get(taskId: string): QrpcTaskRecord | undefined;
    public get(scope: string, taskId: string): QrpcTaskRecord | undefined;
    public get(scopeOrTaskId: string, maybeTaskId?: string): QrpcTaskRecord | undefined {
        if (maybeTaskId === undefined) {
            return this.tasks.get(scopeOrTaskId);
        }
        return this.scopedTasks.get(scopeOrTaskId)?.get(maybeTaskId);
    }

    public update(taskId: string, patch: Partial<QrpcTaskRecord>): void;
    public update(
        scope: string,
        taskId: string,
        condition: QrpcTaskUpdateCondition,
        patch: Partial<QrpcTaskRecord>,
    ): QrpcTaskRecord | undefined;
    public update(
        scopeOrTaskId: string,
        taskIdOrPatch: string | Partial<QrpcTaskRecord>,
        maybeCondition?: QrpcTaskUpdateCondition,
        maybePatch?: Partial<QrpcTaskRecord>,
    ): void | QrpcTaskRecord | undefined {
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
        const condition = maybeCondition ?? {};
        const patch = maybePatch ?? {};
        const record = this.scopedTasks.get(scope)?.get(taskId);
        if (!record) {
            return undefined;
        }
        if (condition.expectedVersion !== undefined && record.version !== condition.expectedVersion) {
            return undefined;
        }
        if (condition.expectedStatuses && !condition.expectedStatuses.includes(record.status)) {
            return undefined;
        }
        const nextVersion = (record.version ?? 0) + 1;
        Object.assign(record, patch, { updatedAt: this.clock(), version: nextVersion });
        return record;
    }

    public delete(taskId: string): void {
        const record = this.tasks.get(taskId);
        this.tasks.delete(taskId);
        if (record?.idempotencyKey !== undefined) {
            releaseLegacyIdempotency(this.idempotency, record.idempotencyKey, taskId);
        }
    }

    public findByIdempotencyKey(key: string): QrpcTaskRecord | undefined {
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

    public findByIdempotency(
        scope: string,
        service: string,
        method: string,
        idempotencyKey: string,
    ): QrpcTaskIdempotencyMatch | undefined {
        const key = encodeTuple([scope, service, method, idempotencyKey]);
        const entry = this.scopedIdempotency.get(key);
        if (!entry) {
            return undefined;
        }
        const record = this.scopedTasks.get(entry.scope)?.get(entry.taskId);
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

    public findByIdempotencyByKey(scope: string, idempotencyKey: string): QrpcTaskIdempotencyMatch[] {
        const matches: QrpcTaskIdempotencyMatch[] = [];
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

    public deleteResult(scope: string, taskId: string): void {
        const record = this.scopedTasks.get(scope)?.get(taskId);
        if (!record) {
            return;
        }
        if (record.result !== undefined || record.error !== undefined) {
            delete record.result;
            delete record.error;
            record.updatedAt = this.clock();
            record.version = (record.version ?? 0) + 1;
        }
    }

    public releaseIdempotency(
        scope: string,
        service: string,
        method: string,
        idempotencyKey: string,
        expectedTaskId?: string,
    ): void {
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

    public stats(): { records: number; resultBytes: number } {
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
                        resultBytes += estimateTaskResultBytes(record.result);
                    } else if (record.error !== undefined) {
                        resultBytes += estimateTaskResultBytes(record.error);
                    }
                }
            }
        }
        return { records, resultBytes };
    }

    public purgeExpired(now: number = this.clock()): void {
        for (const record of this.tasks.values()) {
            const resultDeadline = resultDeadlineOf(record);
            if (resultDeadline !== undefined && resultDeadline <= now) {
                if (record.result !== undefined || record.error !== undefined) {
                    delete record.result;
                    delete record.error;
                    record.updatedAt = now;
                    record.version = (record.version ?? 0) + 1;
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
                const resultDeadline = record.resultExpiresAt ?? record.expiresAt;
                if (resultDeadline !== undefined && resultDeadline <= now) {
                    this.deleteResult(scope, record.taskId);
                }
                const idemDeadline = record.idempotencyExpiresAt ?? record.expiresAt;
                if (idemDeadline !== undefined && idemDeadline <= now && record.idempotencyKey !== undefined) {
                    // An old tombstone must not delete an index entry that now
                    // belongs to a newer task reusing the same idempotency key.
                    this.releaseIdempotency(
                        scope,
                        record.service,
                        record.method,
                        record.idempotencyKey,
                        record.taskId,
                    );
                }
            }
        }
        for (const [key, entry] of this.scopedIdempotency) {
            const record = this.scopedTasks.get(entry.scope)?.get(entry.taskId);
            if (!record) {
                this.scopedIdempotency.delete(key);
            }
        }
    }
}

export interface QrpcTaskRegistryOptions {
    store?: QrpcTaskStore;
    /** Optional Phase 2 scoped store; InMemoryTaskStore implements both contracts. */
    scopedStore?: QrpcScopedTaskStore;
    idGenerator?: QrpcTaskIdGenerator;
    /** Legacy TTL option mapped to both result and idempotency retention. Default 5 min. */
    taskTtlMs?: number;
    /** Starts when execution begins; asks cooperative stop and keeps a pending state. */
    executionTimeoutMs?: number;
    /** Starts when a task enters an explicit terminal state; deletes result/error body. */
    resultRetentionMs?: number;
    /** Starts when a task enters an explicit terminal state; releases idempotency index. */
    idempotencyRetentionMs?: number;
    /** Max time to wait for an existing running task. Default 30s. */
    defaultWaitTimeoutMs?: number;
    /** Poll interval while waiting on external stores. Default 25ms. */
    pollIntervalMs?: number;
    /** Injectable clock for TTL/expiry behavior. Defaults to Date.now. */
    clock?: () => number;
    /** Maximum stored task records. 0 disables the limit. */
    maxTaskRecords?: number;
    /** Maximum total stored result/error bytes. 0 disables the limit. */
    maxTotalResultBytes?: number;
    /** Maximum single result/error body size. 0 disables the limit. */
    maxSingleResultBytes?: number;
    /** Maximum concurrent task waiters. 0 disables the limit. */
    maxWaiters?: number;
}

interface TaskPolicyRuntime {
    taskPolicy: TaskPolicy<any>;
    timeoutMs: number;
}

interface TaskCallRuntime extends TaskPolicyRuntime {
    call: QrpcCallContext;
}

const isTerminal = (status: QrpcTaskStatus): boolean => {
    return status === 'succeeded'
        || status === 'failed'
        || status === 'cancelled'
        || status === 'unknown'
        || status === 'expired';
};

/** States that start result/idempotency retention timers. `unknown` is not one of them. */
const isExplicitTerminal = (status: QrpcTaskStatus): boolean => {
    return status === 'succeeded'
        || status === 'failed'
        || status === 'cancelled';
};

const classifyExecutorResponse = (
    response: rpcResponse,
): 'succeeded' | 'failed' | 'cancelled' | 'unknown' => {
    if (!response.isErr) {
        return 'succeeded';
    }
    if (response.error?.code === QrpcErrorCode.CANCELLED) {
        return 'cancelled';
    }
    if (response.error?.code === QrpcErrorCode.TASK_STATE_UNKNOWN) {
        return 'unknown';
    }
    return 'failed';
};

const cancelledError = (): QrpcErrorInfo => ({
    code: QrpcErrorCode.CANCELLED,
    message: 'Task cancelled.',
    origin: 'remote',
});

const unknownStateError = (taskId: string): QrpcError => new QrpcError({
    code: QrpcErrorCode.TASK_STATE_UNKNOWN,
    message: `Task '${taskId}' state is unknown and requires reconciliation.`,
    origin: 'remote',
});

const delay = (ms: number) => new Promise<void>(resolve => {
    setTimeout(resolve, ms);
});

const taskNotFound = (taskId: string): QrpcError => new QrpcError({
    code: QrpcErrorCode.TASK_NOT_FOUND,
    message: `Task '${taskId}' not found.`,
    origin: 'remote',
});

const taskExpired = (taskId: string): QrpcError => new QrpcError({
    code: QrpcErrorCode.TASK_EXPIRED,
    message: `Task '${taskId}' expired.`,
    origin: 'remote',
});

const idempotencyConflict = (): QrpcError => new QrpcError({
    code: QrpcErrorCode.IDEMPOTENCY_CONFLICT,
    message: 'Idempotency key conflicts with an existing task.',
    origin: 'remote',
});

const sanitizeTaskPolicyError = (e: any, fallbackMessage: string): QrpcError => {
    if (e instanceof QrpcError) {
        return new QrpcError({
            code: e.code,
            message: e.message,
            origin: 'remote',
        });
    }
    return new QrpcError({
        code: QrpcErrorCode.INTERNAL_ERROR,
        message: fallbackMessage,
        origin: 'remote',
    });
};

const runtimeFromCall = (call: QrpcCallContext): TaskPolicyRuntime | undefined => {
    const runtime = getCallPolicyRuntime(call);
    if (!runtime?.taskPolicy) {
        return undefined;
    }
    return {
        taskPolicy: runtime.taskPolicy as TaskPolicy<any>,
        timeoutMs: runtime.timeoutMs ?? DEFAULT_POLICY_TIMEOUT_MS,
    };
};

const currentTaskRuntime = (): TaskCallRuntime | undefined => {
    const call = getRpcCallContext();
    if (!call) {
        return undefined;
    }
    const runtime = runtimeFromCall(call);
    if (!runtime) {
        return undefined;
    }
    return { ...runtime, call };
};

const policyCallView = (call: QrpcCallContext) => buildPolicyCall(
    call,
    call.context,
    call.kind ?? 'call',
    call.args ?? [],
);

const runTaskPolicy = async <T>(
    runtime: TaskPolicyRuntime,
    label: string,
    fallbackMessage: string,
    invoke: () => T | Promise<T>,
): Promise<T> => {
    try {
        return await runPolicyHook(label, runtime.timeoutMs, invoke);
    } catch (e) {
        throw sanitizeTaskPolicyError(e, fallbackMessage);
    }
};

const resolveTaskScopeForCall = async (
    call: QrpcCallContext,
    runtime: TaskPolicyRuntime,
): Promise<string> => {
    const view = policyCallView(call);
    const scope = await runTaskPolicy(
        runtime,
        'getTaskScope',
        'Task scope resolution failed.',
        () => runtime.taskPolicy.getTaskScope(view),
    );
    if (typeof scope !== 'string' || scope.trim().length === 0) {
        throw new QrpcError({
            code: QrpcErrorCode.UNAUTHORIZED,
            message: 'Task scope is required.',
            origin: 'remote',
        });
    }
    return scope;
};

const resolveTaskResourceIdForCall = async (
    call: QrpcCallContext,
    runtime: TaskPolicyRuntime,
): Promise<string | undefined> => {
    if (!runtime.taskPolicy.getTaskResourceId) {
        return undefined;
    }
    const view = policyCallView(call);
    const resourceId = await runTaskPolicy(
        runtime,
        'getTaskResourceId',
        'Task resource resolution failed.',
        () => runtime.taskPolicy.getTaskResourceId!(view),
    );
    if (resourceId !== undefined && typeof resourceId !== 'string') {
        throw new QrpcError({
            code: QrpcErrorCode.INTERNAL_ERROR,
            message: 'Task resource resolution failed.',
            origin: 'remote',
        });
    }
    return resourceId;
};

const taskRefFromRecord = (record: QrpcTaskRecord, scope: string): TaskRef => ({
    taskId: record.taskId,
    service: record.service,
    method: record.method,
    status: record.status,
    scope,
    ...(record.resourceId !== undefined ? { resourceId: record.resourceId } : {}),
});

const authorizeTaskForCall = async (
    call: QrpcCallContext,
    runtime: TaskPolicyRuntime,
    action: Parameters<TaskPolicy<any>['authorizeTask']>[1],
    task: TaskRef,
): Promise<void> => {
    const view = policyCallView(call);
    await runTaskPolicy(
        runtime,
        'authorizeTask',
        'Task authorization failed.',
        () => runtime.taskPolicy.authorizeTask(view, action, task),
    );
};

const toTaskView = (record: QrpcTaskRecord): QrpcTaskView => {
    const view: QrpcTaskView = {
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
export class QrpcTaskRegistry {
    private readonly store: QrpcTaskStore;
    private readonly scopedStore?: QrpcScopedTaskStore;
    private readonly idGenerator: QrpcTaskIdGenerator;
    private readonly executionTimeoutMs: number;
    private readonly resultRetentionMs: number;
    private readonly idempotencyRetentionMs: number;
    private readonly defaultWaitTimeoutMs: number;
    private readonly pollIntervalMs: number;
    private readonly clock: () => number;
    private readonly maxTaskRecords: number;
    private readonly maxTotalResultBytes: number;
    private readonly maxSingleResultBytes: number;
    private readonly maxWaiters: number;
    private pendingTaskCreates = 0;
    private pendingResultBytes = 0;
    private activeWaiters = 0;
    private readonly inflight = new Map<string, {
        controller: AbortController;
        cancelRequested?: boolean;
        timeoutRequested?: boolean;
        managedCancel?: boolean;
    }>();

    constructor(options: QrpcTaskRegistryOptions = {}) {
        this.clock = options.clock ?? (() => Date.now());
        const defaultStore = new InMemoryTaskStore(this.clock);
        this.store = options.store ?? defaultStore;
        this.scopedStore = options.scopedStore
            ?? (hasScopedStoreMethods(this.store) ? this.store as unknown as QrpcScopedTaskStore : undefined);
        this.idGenerator = options.idGenerator ?? new SequentialTaskIdGenerator();
        const legacyTtl = options.taskTtlMs ?? 5 * 60 * 1000;
        const resultRetentionMs = options.resultRetentionMs ?? legacyTtl;
        const idempotencyRetentionMs = options.idempotencyRetentionMs ?? legacyTtl;
        const executionTimeoutMs = options.executionTimeoutMs ?? 0;
        for (const [name, value] of [
            ['taskTtlMs', legacyTtl],
            ['resultRetentionMs', resultRetentionMs],
            ['idempotencyRetentionMs', idempotencyRetentionMs],
            ['executionTimeoutMs', executionTimeoutMs],
        ] as Array<[string, number]>) {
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
        this.defaultWaitTimeoutMs = options.defaultWaitTimeoutMs ?? 30000;
        this.pollIntervalMs = options.pollIntervalMs ?? 25;
        this.maxTaskRecords = options.maxTaskRecords ?? 10000;
        this.maxTotalResultBytes = options.maxTotalResultBytes ?? 50 * 1024 * 1024;
        this.maxSingleResultBytes = options.maxSingleResultBytes ?? 5 * 1024 * 1024;
        this.maxWaiters = options.maxWaiters ?? 1024;
        for (const [name, value] of [
            ['maxTaskRecords', this.maxTaskRecords],
            ['maxTotalResultBytes', this.maxTotalResultBytes],
            ['maxSingleResultBytes', this.maxSingleResultBytes],
            ['maxWaiters', this.maxWaiters],
        ] as Array<[string, number]>) {
            if (!Number.isFinite(value) || value < 0) {
                throw new Error(`${name} must be a non-negative finite number.`);
            }
        }
    }

    private quotaError(message: string): QrpcError {
        return new QrpcError({
            code: QrpcErrorCode.OVERLOADED,
            message,
            origin: 'remote',
        });
    }

    private now(): number {
        return this.clock();
    }

    private retentionPatch(now: number): Pick<QrpcTaskRecord, 'resultExpiresAt' | 'idempotencyExpiresAt' | 'expiresAt'> {
        const resultExpiresAt = now + this.resultRetentionMs;
        return {
            resultExpiresAt,
            idempotencyExpiresAt: now + this.idempotencyRetentionMs,
            expiresAt: resultExpiresAt,
        };
    }

    public get taskStore(): QrpcTaskStore {
        return this.store;
    }

    public get scopedTaskStore(): QrpcScopedTaskStore | undefined {
        return this.scopedStore;
    }

    public isTaskExpired(record: QrpcTaskRecord): boolean {
        const deadline = resultDeadlineOf(record);
        return deadline !== undefined && deadline <= this.now();
    }

    public isIdempotencyExpired(record: QrpcTaskRecord): boolean {
        const deadline = idempotencyDeadlineOf(record);
        return deadline !== undefined && deadline <= this.now();
    }

    private inflightKey(scope: string | undefined, taskId: string): string {
        return scope === undefined ? taskId : encodeTuple(['scope', scope, taskId]);
    }

    public async execute(
        request: rpcRequest,
        call: QrpcCallContext,
        executor: () => Promise<rpcResponse>,
    ): Promise<rpcResponse> {
        const runtime = runtimeFromCall(call);
        if (runtime) {
            return this.executeScoped(request, call, executor, runtime);
        }
        return this.executeLegacy(request, call, executor);
    }

    private async executeLegacy(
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
            const deadline = resultDeadlineOf(existing);
            if (deadline !== undefined && deadline <= now) {
                return { isErr: true, error: { code: QrpcErrorCode.TASK_EXPIRED, message: `Task '${existing.taskId}' expired.`, origin: 'remote' } };
            }
            if (existing.status === 'unknown') {
                return { isErr: true, error: unknownStateError(existing.taskId).toInfo() };
            }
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
            const deadline = resultDeadlineOf(begun.record);
            if (deadline !== undefined && deadline <= now) {
                return { isErr: true, error: { code: QrpcErrorCode.TASK_EXPIRED, message: `Task '${begun.record.taskId}' expired.`, origin: 'remote' } };
            }
            if (begun.record.status === 'unknown') {
                return { isErr: true, error: unknownStateError(begun.record.taskId).toInfo() };
            }
            markCallReplayed(call);
            return this.replayOrWait(begun.record, call);
        }

        call.taskId = record.taskId;

        const controller = new AbortController();
        const entry: { controller: AbortController; cancelRequested?: boolean; timeoutRequested?: boolean; managedCancel?: boolean } = {
            controller,
            managedCancel: false,
        };
        this.inflight.set(record.taskId, entry);
        const externalSignal = call.signal;
        if (externalSignal) {
            if (externalSignal.aborted) {
                controller.abort();
            } else {
                externalSignal.addEventListener('abort', () => controller.abort());
            }
        }
        call.signal = controller.signal;
        let timeoutTimer: ReturnType<typeof setTimeout> | undefined;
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
                    const bytes = estimateTaskResultBytes(response.remoteReturned);
                    if (this.maxSingleResultBytes > 0 && bytes > this.maxSingleResultBytes) {
                        const error: QrpcErrorInfo = {
                            code: QrpcErrorCode.OVERLOADED,
                            message: 'Task result exceeds single-result size limit.',
                            origin: 'remote',
                        };
                        await this.finish(record.taskId, 'failed', { error });
                        return { isErr: true, error };
                    }
                    await this.finish(record.taskId, 'succeeded', { result: response.remoteReturned });
                } else if (finalStatus === 'cancelled') {
                    await this.finish(record.taskId, 'cancelled', { error: response.error ?? cancelledError() });
                } else if (finalStatus === 'unknown') {
                    await this.store.update(record.taskId, { status: 'unknown', error: response.error });
                } else {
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
            } else {
                const bytes = estimateTaskResultBytes(response.remoteReturned);
                if (this.maxSingleResultBytes > 0 && bytes > this.maxSingleResultBytes) {
                    const error: QrpcErrorInfo = {
                        code: QrpcErrorCode.OVERLOADED,
                        message: 'Task result exceeds single-result size limit.',
                        origin: 'remote',
                    };
                    await this.finish(record.taskId, 'failed', { error });
                    return { isErr: true, error };
                }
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
            if (entry.managedCancel || entry.timeoutRequested) {
                const finalStatus = error.code === QrpcErrorCode.CANCELLED
                    ? 'cancelled'
                    : error.code === QrpcErrorCode.TASK_STATE_UNKNOWN
                        ? 'unknown'
                        : 'failed';
                if (finalStatus === 'unknown') {
                    await this.store.update(record.taskId, { status: 'unknown', error });
                } else {
                    await this.finish(record.taskId, finalStatus, { error });
                }
            } else {
                await this.finish(record.taskId, 'failed', { error });
            }
            return { isErr: true, error };
        } finally {
            if (timeoutTimer !== undefined) {
                clearTimeout(timeoutTimer);
            }
            this.inflight.delete(record.taskId);
            if (this.store.purgeExpired) {
                await this.store.purgeExpired();
            }
        }
    }

    private async executeScoped(
        request: rpcRequest,
        call: QrpcCallContext,
        executor: () => Promise<rpcResponse>,
        runtime: TaskPolicyRuntime,
    ): Promise<rpcResponse> {
        const scoped = this.scopedStore;
        if (!scoped) {
            throw new QrpcError({
                code: QrpcErrorCode.INTERNAL_ERROR,
                message: 'Scoped task store is required in protected mode.',
                origin: 'remote',
            });
        }

        const now = this.now();
        const idempotencyKey = call.idempotencyKey;
        const scope = await resolveTaskScopeForCall(call, runtime);
        const digest = await computeTaskDigest(call.args ?? request.args ?? []);
        const callService = call.service;
        const callMethod = call.method;
        const clientTaskId = call.taskId;

        let keyBundle: QrpcTaskIdempotencyMatch | undefined;
        let taskRecord: QrpcTaskRecord | undefined;
        if (idempotencyKey !== undefined) {
            keyBundle = await scoped.findByIdempotency(scope, callService, callMethod, idempotencyKey);
            if (keyBundle && this.isIdempotencyExpired(keyBundle.record)) {
                await scoped.releaseIdempotency(
                    scope,
                    callService,
                    callMethod,
                    idempotencyKey,
                    keyBundle.record.taskId,
                );
                keyBundle = undefined;
            }
        }
        if (clientTaskId !== undefined) {
            taskRecord = await scoped.get(scope, clientTaskId);
        }

        let candidate: QrpcTaskIdempotencyMatch | undefined;
        let conflictAfterAuth = false;
        if (idempotencyKey !== undefined && clientTaskId !== undefined) {
            if (keyBundle && taskRecord) {
                candidate = { record: keyBundle.record, digest: keyBundle.digest ?? keyBundle.record.digest };
                conflictAfterAuth = keyBundle.record.taskId !== taskRecord.taskId;
            } else if (keyBundle) {
                candidate = { record: keyBundle.record, digest: keyBundle.digest ?? keyBundle.record.digest };
                conflictAfterAuth = keyBundle.record.taskId !== clientTaskId;
            } else if (taskRecord) {
                candidate = { record: taskRecord, digest: taskRecord.digest };
                conflictAfterAuth = taskRecord.idempotencyKey !== idempotencyKey;
            } else {
                throw taskNotFound(clientTaskId);
            }
        } else if (idempotencyKey !== undefined) {
            if (keyBundle) {
                candidate = { record: keyBundle.record, digest: keyBundle.digest ?? keyBundle.record.digest };
            }
        } else if (clientTaskId !== undefined) {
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
            if (!taskDigestsEqual(candidate.digest ?? record.digest, digest)) {
                throw idempotencyConflict();
            }
            call.taskId = record.taskId;
            if (this.isTaskExpired(record)) {
                throw taskExpired(record.taskId);
            }
            if (record.status === 'unknown') {
                throw unknownStateError(record.taskId);
            }
            markCallReplayed(call);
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
        const record: QrpcTaskRecord = {
            taskId,
            idempotencyKey,
            service: callService,
            method: callMethod,
            status: 'queued',
            createdAt: now,
            updatedAt: now,
            owner: call.user?.id,
            resourceId,
            digest,
        };

        await authorizeTaskForCall(call, runtime, 'create', taskRefFromRecord(record, scope));
        const taskStats = scoped.stats?.();
        if (this.maxTaskRecords > 0
            && ((taskStats?.records ?? 0) + this.pendingTaskCreates) >= this.maxTaskRecords) {
            throw this.quotaError('Task capacity exceeded.');
        }
        this.pendingTaskCreates++;
        let begun: QrpcScopedTaskBeginResult;
        try {
            begun = await scoped.begin(scope, record, digest);
            if (begun.status !== 'created' && begun.record && idempotencyKey !== undefined && this.isIdempotencyExpired(begun.record)) {
                await scoped.releaseIdempotency(
                    scope,
                    callService,
                    callMethod,
                    idempotencyKey,
                    begun.record.taskId,
                );
                begun = await scoped.begin(scope, record, digest);
            }
        } finally {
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
                || !taskDigestsEqual(begun.digest ?? existing.digest, digest)) {
                throw idempotencyConflict();
            }
            call.taskId = existing.taskId;
            if (this.isTaskExpired(existing)) {
                throw taskExpired(existing.taskId);
            }
            if (existing.status === 'unknown') {
                throw unknownStateError(existing.taskId);
            }
            markCallReplayed(call);
            return this.replayOrWaitScoped(scope, existing, call, runtime);
        }

        const created = begun.record ?? record;
        call.taskId = created.taskId;

        const controller = new AbortController();
        const key = this.inflightKey(scope, created.taskId);
        const entry: {
            controller: AbortController;
            cancelRequested?: boolean;
            timeoutRequested?: boolean;
        } = { controller };
        this.inflight.set(key, entry);
        // The request signal only ends a caller wait; it must not cancel an
        // already-started device task on disconnect/timeout.
        call.signal = controller.signal;
        let timeoutTimer: ReturnType<typeof setTimeout> | undefined;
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
            const running = await scoped.update(
                scope,
                created.taskId,
                { expectedVersion: current.version, expectedStatuses: ['queued'] },
                { status: 'running' },
            );
            if (!running) {
                const latest = await scoped.get(scope, created.taskId);
                if (latest?.status === 'cancelled') {
                    return { isErr: true, error: latest.error ?? cancelledError() };
                }
                if (latest?.status === 'unknown') {
                    return { isErr: true, error: latest.error ?? { code: QrpcErrorCode.TASK_STATE_UNKNOWN, message: 'Task outcome is unknown.', origin: 'remote' } };
                }
                if (latest) {
                    current = latest;
                }
            } else {
                current = running;
            }

            const response = await executor();
            const finalStatus = classifyExecutorResponse(response);
            if (finalStatus === 'succeeded') {
                const resultBytes = estimateTaskResultBytes(response.remoteReturned);
                const resultStats = scoped.stats?.();
                const withinSingle = this.maxSingleResultBytes === 0 || resultBytes <= this.maxSingleResultBytes;
                const withinTotal = this.maxTotalResultBytes === 0
                    || ((resultStats?.resultBytes ?? 0) + this.pendingResultBytes + resultBytes) <= this.maxTotalResultBytes;
                if (!withinSingle || !withinTotal) {
                    const error: QrpcErrorInfo = {
                        code: QrpcErrorCode.OVERLOADED,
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
                } finally {
                    this.pendingResultBytes -= resultBytes;
                }
            } else if (finalStatus === 'cancelled') {
                await this.finalizeScoped(scope, created.taskId, 'cancelled', { error: response.error ?? cancelledError() });
            } else if (finalStatus === 'unknown') {
                await this.finalizeScoped(scope, created.taskId, 'unknown', { error: response.error });
                return { isErr: true, error: response.error ?? { code: QrpcErrorCode.TASK_STATE_UNKNOWN, message: 'Task outcome is unknown.', origin: 'remote' } };
            } else {
                await this.finalizeScoped(scope, created.taskId, 'failed', { error: response.error });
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
            const finalStatus = error.code === QrpcErrorCode.CANCELLED
                ? 'cancelled'
                : error.code === QrpcErrorCode.TASK_STATE_UNKNOWN
                    ? 'unknown'
                    : 'failed';
            await this.finalizeScoped(scope, created.taskId, finalStatus, { error });
            return { isErr: true, error };
        } finally {
            if (timeoutTimer !== undefined) {
                clearTimeout(timeoutTimer);
            }
            this.inflight.delete(key);
            if (scoped.purgeExpired) {
                await scoped.purgeExpired(this.now());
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
        if (record.status === 'unknown') {
            return {
                isErr: true,
                error: record.error ?? {
                    code: QrpcErrorCode.TASK_STATE_UNKNOWN,
                    message: `Task '${record.taskId}' state is unknown and requires reconciliation.`,
                    origin: 'remote',
                },
            };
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

    private async replayOrWaitScoped(
        scope: string,
        record: QrpcTaskRecord,
        call: QrpcCallContext,
        runtime: TaskPolicyRuntime,
    ): Promise<rpcResponse> {
        const toTerminalResponse = async (resultRecord: QrpcTaskRecord): Promise<rpcResponse> => {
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
                    error: resultRecord.error ?? {
                        code: QrpcErrorCode.TASK_STATE_UNKNOWN,
                        message: `Task '${resultRecord.taskId}' state is unknown and requires reconciliation.`,
                        origin: 'remote',
                    },
                };
            }
            if (resultRecord.status === 'cancelled' || resultRecord.status === 'expired') {
                return {
                    isErr: true,
                    error: resultRecord.error ?? {
                        code: resultRecord.status === 'expired' ? QrpcErrorCode.TASK_EXPIRED : QrpcErrorCode.CANCELLED,
                        message: `Task ${resultRecord.status}.`,
                        origin: 'remote',
                    },
                };
            }
            return {
                isErr: true,
                error: resultRecord.error ?? {
                    code: QrpcErrorCode.INTERNAL_ERROR,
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
        const now = this.now();
        const extra: Partial<QrpcTaskRecord> = {};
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

    private async finalizeScoped(
        scope: string,
        taskId: string,
        status: QrpcTaskStatus,
        patch: Partial<QrpcTaskRecord>,
    ): Promise<QrpcTaskRecord | undefined> {
        const scoped = this.scopedStore!;
        const latest = await scoped.get(scope, taskId);
        if (!latest) {
            return undefined;
        }
        const now = this.now();
        const updatePatch: Partial<QrpcTaskRecord> = {
            status,
            ...patch,
        };
        if (isExplicitTerminal(status)) {
            Object.assign(updatePatch, this.retentionPatch(now));
            if (status === 'cancelled') {
                updatePatch.cancelledAt = now;
            }
        } else if (status === 'unknown') {
            // Unknown tasks retain their operation/idempotency record without
            // ordinary result TTL until reconciled.
            updatePatch.resultExpiresAt = undefined;
            updatePatch.idempotencyExpiresAt = undefined;
            updatePatch.expiresAt = undefined;
        }
        return scoped.update(
            scope,
            taskId,
            { expectedVersion: latest.version, expectedStatuses: ['queued', 'running', 'cancelling'] },
            updatePatch,
        );
    }

    public async get(taskId: string, owner?: string): Promise<QrpcTaskRecord | undefined> {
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

    public async getByIdempotencyKey(key: string, owner?: string): Promise<QrpcTaskRecord | undefined> {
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

    public async getScoped(scope: string, taskId: string): Promise<QrpcTaskRecord | undefined> {
        if (!this.scopedStore) {
            throw new QrpcError({
                code: QrpcErrorCode.INTERNAL_ERROR,
                message: 'Scoped task store is required in protected mode.',
                origin: 'remote',
            });
        }
        return this.scopedStore.get(scope, taskId);
    }

    public async getByIdempotencyKeyScoped(
        scope: string,
        service: string,
        method: string,
        idempotencyKey: string,
    ): Promise<QrpcTaskRecord | undefined> {
        if (!this.scopedStore) {
            throw new QrpcError({
                code: QrpcErrorCode.INTERNAL_ERROR,
                message: 'Scoped task store is required in protected mode.',
                origin: 'remote',
            });
        }
        const match = await this.scopedStore.findByIdempotency(scope, service, method, idempotencyKey);
        return match?.record;
    }

    public async findByIdempotencyKeyScoped(
        scope: string,
        idempotencyKey: string,
    ): Promise<QrpcTaskRecord[]> {
        if (!this.scopedStore) {
            throw new QrpcError({
                code: QrpcErrorCode.INTERNAL_ERROR,
                message: 'Scoped task store is required in protected mode.',
                origin: 'remote',
            });
        }
        if (!this.scopedStore.findByIdempotencyByKey) {
            throw new QrpcError({
                code: QrpcErrorCode.INVALID_REQUEST,
                message: 'Task lookup requires service, method and idempotency key.',
                origin: 'remote',
            });
        }
        const matches = await this.scopedStore.findByIdempotencyByKey(scope, idempotencyKey);
        return matches.map(match => match.record);
    }

    public async cancel(taskId: string, owner?: string): Promise<QrpcTaskRecord> {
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

        const error: QrpcErrorInfo = {
            code: QrpcErrorCode.CANCELLED,
            message: 'Task cancelled.',
            origin: 'remote',
        };
        await this.finish(taskId, 'cancelled', { error });
        return (await this.store.get(taskId))!;
    }

    public async requestCancel(taskId: string, owner?: string): Promise<QrpcTaskCancelResult> {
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

    public async cancelScoped(scope: string, taskId: string): Promise<QrpcTaskRecord> {
        const scoped = this.scopedStore;
        if (!scoped) {
            throw new QrpcError({
                code: QrpcErrorCode.INTERNAL_ERROR,
                message: 'Scoped task store is required in protected mode.',
                origin: 'remote',
            });
        }
        await this.requestCancelScoped(scope, taskId);
        return (await scoped.get(scope, taskId))!;
    }

    public async requestCancelScoped(scope: string, taskId: string): Promise<QrpcTaskCancelResult> {
        const scoped = this.scopedStore;
        if (!scoped) {
            throw new QrpcError({
                code: QrpcErrorCode.INTERNAL_ERROR,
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
                const updated = await scoped.update(
                    scope,
                    taskId,
                    { expectedVersion: record.version, expectedStatuses: ['queued'] },
                    {
                        status: 'cancelled',
                        error: cancelledError(),
                        cancelledAt: cancelledNow,
                        ...this.retentionPatch(cancelledNow),
                    },
                );
                if (updated) {
                    return { accepted: true, taskId, status: 'cancelled' };
                }
                continue;
            }
            if (record.status === 'running') {
                const updated = await scoped.update(
                    scope,
                    taskId,
                    { expectedVersion: record.version, expectedStatuses: ['running'] },
                    {
                        status: 'cancelling',
                        cancelRequestedAt: this.now(),
                    },
                );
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

    public async resolveUnknownScoped(
        scope: string,
        taskId: string,
        resolution: QrpcTaskUnknownResolution,
    ): Promise<QrpcTaskRecord> {
        const scoped = this.scopedStore;
        if (!scoped) {
            throw new QrpcError({
                code: QrpcErrorCode.INTERNAL_ERROR,
                message: 'Scoped task store is required in protected mode.',
                origin: 'remote',
            });
        }
        const record = await scoped.get(scope, taskId);
        if (!record) {
            throw taskNotFound(taskId);
        }
        if (record.status !== 'unknown') {
            throw new QrpcError({
                code: QrpcErrorCode.INVALID_REQUEST,
                message: 'Task is not in unknown state.',
                origin: 'remote',
            });
        }
        const patch: Partial<QrpcTaskRecord> = resolution.status === 'succeeded'
            ? { result: resolution.result, error: undefined }
            : {
                error: resolution.error ?? (
                    resolution.status === 'cancelled'
                        ? cancelledError()
                        : { code: QrpcErrorCode.INTERNAL_ERROR, message: 'Task failed.', origin: 'remote' }
                ),
            };
        const updated = await scoped.update(
            scope,
            taskId,
            { expectedVersion: record.version, expectedStatuses: ['unknown'] },
            {
                status: resolution.status,
                ...patch,
                ...this.retentionPatch(this.now()),
            },
        );
        if (!updated) {
            throw new QrpcError({
                code: QrpcErrorCode.TASK_IN_PROGRESS,
                message: 'Task state changed concurrently.',
                origin: 'remote',
            });
        }
        return updated;
    }

    public async resolveUnknown(
        taskId: string,
        resolution: QrpcTaskUnknownResolution,
        owner?: string,
    ): Promise<QrpcTaskRecord> {
        const record = await this.get(taskId, owner);
        if (!record) {
            throw taskNotFound(taskId);
        }
        if (record.status !== 'unknown') {
            throw new QrpcError({
                code: QrpcErrorCode.INVALID_REQUEST,
                message: 'Task is not in unknown state.',
                origin: 'remote',
            });
        }
        const patch: Partial<QrpcTaskRecord> = resolution.status === 'succeeded'
            ? { result: resolution.result, error: undefined }
            : {
                error: resolution.error ?? (
                    resolution.status === 'cancelled'
                        ? cancelledError()
                        : { code: QrpcErrorCode.INTERNAL_ERROR, message: 'Task failed.', origin: 'remote' }
                ),
            };
        const now = this.now();
        await this.store.update(taskId, {
            status: resolution.status,
            ...this.retentionPatch(now),
            ...(resolution.status === 'cancelled' ? { cancelledAt: now } : {}),
            ...patch,
        });
        return (await this.store.get(taskId))!;
    }

    public async wait(taskId: string, timeoutMs?: number, owner?: string): Promise<QrpcTaskRecord> {
        if (this.maxWaiters > 0 && this.activeWaiters >= this.maxWaiters) {
            throw this.quotaError('Too many task waiters.');
        }
        this.activeWaiters++;
        try {
            const waitMs = timeoutMs ?? this.defaultWaitTimeoutMs;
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
                    throw new QrpcError({
                        code: QrpcErrorCode.TIMEOUT,
                        message: `Task '${taskId}' wait timeout after ${waitMs}ms.`,
                        origin: 'remote',
                    });
                }
                await delay(this.pollIntervalMs);
            }
        } finally {
            this.activeWaiters--;
        }
    }

    public async waitScoped(
        scope: string,
        taskId: string,
        timeoutMs?: number,
        signal?: QrpcAbortSignalLike,
    ): Promise<QrpcTaskRecord> {
        const scoped = this.scopedStore;
        if (!scoped) {
            throw new QrpcError({
                code: QrpcErrorCode.INTERNAL_ERROR,
                message: 'Scoped task store is required in protected mode.',
                origin: 'remote',
            });
        }
        if (this.maxWaiters > 0 && this.activeWaiters >= this.maxWaiters) {
            throw this.quotaError('Too many task waiters.');
        }
        this.activeWaiters++;
        try {
            const waitMs = timeoutMs ?? this.defaultWaitTimeoutMs;
            const deadline = this.now() + waitMs;

            while (true) {
                if (signal?.aborted) {
                    throw new QrpcError({
                        code: QrpcErrorCode.CANCELLED,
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
                    throw new QrpcError({
                        code: QrpcErrorCode.TIMEOUT,
                        message: `Task '${taskId}' wait timeout after ${waitMs}ms.`,
                        origin: 'remote',
                    });
                }
                await delay(this.pollIntervalMs);
            }
        } finally {
            this.activeWaiters--;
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

    async get(taskId: string): Promise<QrpcTaskView> {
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

    async getByIdempotencyKey(
        serviceOrKey: string,
        method?: string,
        idempotencyKey?: string,
    ): Promise<QrpcTaskView> {
        const runtime = currentTaskRuntime();
        if (!runtime) {
            const key = idempotencyKey ?? serviceOrKey;
            const record = await this.registry.getByIdempotencyKey(key, currentTaskOwner());
            if (!record) {
                throw new QrpcError({
                    code: QrpcErrorCode.TASK_NOT_FOUND,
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
        let record: QrpcTaskRecord | undefined;
        if (method !== undefined && idempotencyKey !== undefined) {
            record = await this.registry.getByIdempotencyKeyScoped(
                scope,
                serviceOrKey,
                method,
                idempotencyKey,
            );
        } else if (method === undefined && idempotencyKey === undefined) {
            const matches = await this.registry.findByIdempotencyKeyScoped(scope, serviceOrKey);
            if (matches.length > 1) {
                throw new QrpcError({
                    code: QrpcErrorCode.INVALID_REQUEST,
                    message: 'Ambiguous task lookup: specify service and method.',
                    origin: 'remote',
                });
            }
            record = matches[0];
        } else {
            throw new QrpcError({
                code: QrpcErrorCode.INVALID_REQUEST,
                message: 'Task lookup requires service, method and idempotency key.',
                origin: 'remote',
            });
        }
        if (!record) {
            throw new QrpcError({
                code: QrpcErrorCode.TASK_NOT_FOUND,
                message: `Task for idempotency key '${idempotencyKey ?? serviceOrKey}' not found.`,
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

    async cancel(taskId: string): Promise<QrpcTaskView> {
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
        return toTaskView((await this.registry.getScoped(scope, taskId))!);
    }

    async requestCancel(taskId: string): Promise<QrpcTaskCancelResult> {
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

    async wait(taskId: string, timeoutMs?: number): Promise<QrpcTaskView> {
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
        const waited = await this.registry.waitScoped(
            scope,
            taskId,
            timeoutMs,
            runtime.call.signal,
        );
        if (this.registry.isTaskExpired(waited)) {
            await authorizeTaskForCall(runtime.call, runtime, 'readResult', taskRefFromRecord(waited, scope));
            throw taskExpired(taskId);
        }
        await authorizeTaskForCall(runtime.call, runtime, 'readResult', taskRefFromRecord(waited, scope));
        return toTaskView(waited);
    }
}
