import { QrpcCallContext, rpcRequest, rpcResponse } from './interfaces';
import { QrpcErrorInfo } from './errors';
export declare const QRPC_TASK_SERVICE = "__qrpc_task";
export type QrpcTaskStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'expired';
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
    begin(scope: string, record: QrpcTaskRecord, digest?: QrpcTaskDigest): Promise<QrpcScopedTaskBeginResult> | QrpcScopedTaskBeginResult;
    get(scope: string, taskId: string): Promise<QrpcTaskRecord | undefined> | QrpcTaskRecord | undefined;
    update(scope: string, taskId: string, condition: QrpcTaskUpdateCondition, patch: Partial<QrpcTaskRecord>): Promise<QrpcTaskRecord | undefined> | QrpcTaskRecord | undefined;
    findByIdempotency(scope: string, service: string, method: string, idempotencyKey: string): Promise<{
        record: QrpcTaskRecord;
        digest?: QrpcTaskDigest;
    } | undefined> | {
        record: QrpcTaskRecord;
        digest?: QrpcTaskDigest;
    } | undefined;
    deleteResult(scope: string, taskId: string): Promise<void> | void;
    releaseIdempotency(scope: string, service: string, method: string, idempotencyKey: string): Promise<void> | void;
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
export declare class SequentialTaskIdGenerator implements QrpcTaskIdGenerator {
    next(): string;
}
export declare class InMemoryTaskStore implements QrpcTaskStore {
    private readonly clock;
    private readonly tasks;
    private readonly idempotency;
    constructor(clock?: () => number);
    begin(record: QrpcTaskRecord): QrpcTaskBeginResult;
    get(taskId: string): QrpcTaskRecord | undefined;
    update(taskId: string, patch: Partial<QrpcTaskRecord>): void;
    delete(taskId: string): void;
    findByIdempotencyKey(key: string): QrpcTaskRecord | undefined;
    purgeExpired(now?: number): void;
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
/**
 * At-least-once task execution with idempotent replay. Wrap every dispatched
 * call through this registry when task/idempotency semantics are requested.
 */
export declare class QrpcTaskRegistry {
    private readonly store;
    private readonly idGenerator;
    private readonly taskTtlMs;
    private readonly defaultWaitTimeoutMs;
    private readonly pollIntervalMs;
    private readonly clock;
    private readonly inflight;
    constructor(options?: QrpcTaskRegistryOptions);
    private now;
    get taskStore(): QrpcTaskStore;
    execute(request: rpcRequest, call: QrpcCallContext, executor: () => Promise<rpcResponse>): Promise<rpcResponse>;
    private replayOrWait;
    private waitTimeout;
    private finish;
    get(taskId: string, owner?: string): Promise<QrpcTaskRecord | undefined>;
    getByIdempotencyKey(key: string, owner?: string): Promise<QrpcTaskRecord | undefined>;
    cancel(taskId: string, owner?: string): Promise<QrpcTaskRecord>;
    wait(taskId: string, timeoutMs?: number): Promise<QrpcTaskRecord>;
    private checkOwner;
}
/** Built-in task service, register it under {@link QRPC_TASK_SERVICE}. */
export declare class QrpcTaskService {
    private readonly registry;
    constructor(registry: QrpcTaskRegistry);
    get(taskId: string): Promise<QrpcTaskRecord>;
    getByIdempotencyKey(idempotencyKey: string): Promise<QrpcTaskRecord>;
    cancel(taskId: string): Promise<QrpcTaskRecord>;
    wait(taskId: string, timeoutMs?: number): Promise<QrpcTaskRecord>;
}
//# sourceMappingURL=tasks.d.ts.map