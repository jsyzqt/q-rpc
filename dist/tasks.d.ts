import { QrpcAbortSignalLike, QrpcCallContext, rpcRequest, rpcResponse } from './interfaces';
import { QrpcError, QrpcErrorInfo } from './errors';
export declare const QRPC_TASK_SERVICE = "__qrpc_task";
export type QrpcTaskStatus = 'queued' | 'running' | 'cancelling' | 'succeeded' | 'failed' | 'cancelled' | 'unknown' | 'expired';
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
export declare class QrpcTaskUnknownError extends QrpcError {
    constructor(message?: string);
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
    begin(scope: string, record: QrpcTaskRecord, digest?: QrpcTaskDigest): Promise<QrpcScopedTaskBeginResult> | QrpcScopedTaskBeginResult;
    get(scope: string, taskId: string): Promise<QrpcTaskRecord | undefined> | QrpcTaskRecord | undefined;
    update(scope: string, taskId: string, condition: QrpcTaskUpdateCondition, patch: Partial<QrpcTaskRecord>): Promise<QrpcTaskRecord | undefined> | QrpcTaskRecord | undefined;
    findByIdempotency(scope: string, service: string, method: string, idempotencyKey: string): Promise<QrpcTaskIdempotencyMatch | undefined> | QrpcTaskIdempotencyMatch | undefined;
    findByIdempotencyByKey?(scope: string, idempotencyKey: string): Promise<QrpcTaskIdempotencyMatch[]> | QrpcTaskIdempotencyMatch[];
    deleteResult(scope: string, taskId: string): Promise<void> | void;
    /**
     * Release an idempotency index entry. When `expectedTaskId` is provided,
     * implementations must atomically delete only if the index still points to
     * that task; callers should always pass it when cleaning up a task record.
     */
    releaseIdempotency(scope: string, service: string, method: string, idempotencyKey: string, expectedTaskId?: string): Promise<void> | void;
    purgeExpired(now?: number): Promise<void> | void;
    reserve?(reservation: QrpcTaskReservation): Promise<void> | void;
    release?(reservation: QrpcTaskReservation): Promise<void> | void;
    stats?(): {
        records: number;
        resultBytes: number;
    };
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
export declare class SequentialTaskIdGenerator implements QrpcTaskIdGenerator {
    next(): string;
}
/** Rough deterministic byte estimate used for result quota accounting. */
export declare const estimateTaskResultBytes: (value: any, seen?: WeakSet<object>, depth?: number) => number;
export declare class InMemoryTaskStore implements QrpcTaskStore, QrpcScopedTaskStore {
    private readonly clock;
    private readonly tasks;
    private readonly idempotency;
    private readonly scopedTasks;
    private readonly scopedIdempotency;
    constructor(clock?: () => number);
    begin(record: QrpcTaskRecord): QrpcTaskBeginResult;
    begin(scope: string, record: QrpcTaskRecord, digest?: QrpcTaskDigest): QrpcScopedTaskBeginResult;
    get(taskId: string): QrpcTaskRecord | undefined;
    get(scope: string, taskId: string): QrpcTaskRecord | undefined;
    update(taskId: string, patch: Partial<QrpcTaskRecord>): void;
    update(scope: string, taskId: string, condition: QrpcTaskUpdateCondition, patch: Partial<QrpcTaskRecord>): QrpcTaskRecord | undefined;
    delete(taskId: string): void;
    findByIdempotencyKey(key: string): QrpcTaskRecord | undefined;
    findByIdempotency(scope: string, service: string, method: string, idempotencyKey: string): QrpcTaskIdempotencyMatch | undefined;
    findByIdempotencyByKey(scope: string, idempotencyKey: string): QrpcTaskIdempotencyMatch[];
    deleteResult(scope: string, taskId: string): void;
    releaseIdempotency(scope: string, service: string, method: string, idempotencyKey: string, expectedTaskId?: string): void;
    stats(): {
        records: number;
        resultBytes: number;
    };
    purgeExpired(now?: number): void;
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
/**
 * At-least-once task execution with idempotent replay. Wrap every dispatched
 * call through this registry when task/idempotency semantics are requested.
 */
export declare class QrpcTaskRegistry {
    private readonly store;
    private readonly scopedStore?;
    private readonly idGenerator;
    private readonly executionTimeoutMs;
    private readonly resultRetentionMs;
    private readonly idempotencyRetentionMs;
    private readonly defaultWaitTimeoutMs;
    private readonly pollIntervalMs;
    private readonly clock;
    private readonly maxTaskRecords;
    private readonly maxTotalResultBytes;
    private readonly maxSingleResultBytes;
    private readonly maxWaiters;
    private pendingTaskCreates;
    private pendingResultBytes;
    private activeWaiters;
    private readonly inflight;
    constructor(options?: QrpcTaskRegistryOptions);
    private quotaError;
    private now;
    private retentionPatch;
    get taskStore(): QrpcTaskStore;
    get scopedTaskStore(): QrpcScopedTaskStore | undefined;
    isTaskExpired(record: QrpcTaskRecord): boolean;
    isIdempotencyExpired(record: QrpcTaskRecord): boolean;
    private inflightKey;
    execute(request: rpcRequest, call: QrpcCallContext, executor: () => Promise<rpcResponse>): Promise<rpcResponse>;
    private executeLegacy;
    private executeScoped;
    private replayOrWait;
    private replayOrWaitScoped;
    private waitTimeout;
    private finish;
    private finalizeScoped;
    get(taskId: string, owner?: string): Promise<QrpcTaskRecord | undefined>;
    getByIdempotencyKey(key: string, owner?: string): Promise<QrpcTaskRecord | undefined>;
    getScoped(scope: string, taskId: string): Promise<QrpcTaskRecord | undefined>;
    getByIdempotencyKeyScoped(scope: string, service: string, method: string, idempotencyKey: string): Promise<QrpcTaskRecord | undefined>;
    findByIdempotencyKeyScoped(scope: string, idempotencyKey: string): Promise<QrpcTaskRecord[]>;
    cancel(taskId: string, owner?: string): Promise<QrpcTaskRecord>;
    requestCancel(taskId: string, owner?: string): Promise<QrpcTaskCancelResult>;
    cancelScoped(scope: string, taskId: string): Promise<QrpcTaskRecord>;
    requestCancelScoped(scope: string, taskId: string): Promise<QrpcTaskCancelResult>;
    resolveUnknownScoped(scope: string, taskId: string, resolution: QrpcTaskUnknownResolution): Promise<QrpcTaskRecord>;
    resolveUnknown(taskId: string, resolution: QrpcTaskUnknownResolution, owner?: string): Promise<QrpcTaskRecord>;
    wait(taskId: string, timeoutMs?: number, owner?: string): Promise<QrpcTaskRecord>;
    waitScoped(scope: string, taskId: string, timeoutMs?: number, signal?: QrpcAbortSignalLike): Promise<QrpcTaskRecord>;
    private checkOwner;
}
/** Built-in task service, register it under {@link QRPC_TASK_SERVICE}. */
export declare class QrpcTaskService {
    private readonly registry;
    constructor(registry: QrpcTaskRegistry);
    get(taskId: string): Promise<QrpcTaskView>;
    getByIdempotencyKey(serviceOrKey: string, method?: string, idempotencyKey?: string): Promise<QrpcTaskView>;
    cancel(taskId: string): Promise<QrpcTaskView>;
    requestCancel(taskId: string): Promise<QrpcTaskCancelResult>;
    wait(taskId: string, timeoutMs?: number): Promise<QrpcTaskView>;
}
//# sourceMappingURL=tasks.d.ts.map