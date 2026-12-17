import { QrpcCallContext, rpcRequest, rpcResponse } from './interfaces';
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
    /** Versioned argument digest (internal; removed from public task DTOs). */
    digest?: QrpcTaskDigest;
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

const encodeTuple = (parts: readonly string[]): string => {
    return parts.map(part => `${part.length}:${part}`).join('|');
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
                return { status: 'existing', record: existing, digest: existing.digest };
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
        if (record?.idempotencyKey) {
            this.idempotency.delete(record.idempotencyKey);
        }
    }

    public findByIdempotencyKey(key: string): QrpcTaskRecord | undefined {
        const taskId = this.idempotency.get(key);
        return taskId ? this.tasks.get(taskId) : undefined;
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
        return { record, digest: record.digest };
    }

    public findByIdempotencyByKey(scope: string, idempotencyKey: string): QrpcTaskIdempotencyMatch[] {
        const matches: QrpcTaskIdempotencyMatch[] = [];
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

    public deleteResult(scope: string, taskId: string): void {
        const record = this.scopedTasks.get(scope)?.get(taskId);
        if (!record) {
            return;
        }
        delete record.result;
        record.updatedAt = this.clock();
        record.version = (record.version ?? 0) + 1;
    }

    public releaseIdempotency(
        scope: string,
        service: string,
        method: string,
        idempotencyKey: string,
    ): void {
        const key = encodeTuple([scope, service, method, idempotencyKey]);
        this.scopedIdempotency.delete(key);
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
    /** How long terminal task records are retained for status/replay. Default 5 min. */
    taskTtlMs?: number;
    /** Max time to wait for an existing running task. Default 30s. */
    defaultWaitTimeoutMs?: number;
    /** Poll interval while waiting on external stores. Default 25ms. */
    pollIntervalMs?: number;
    /** Injectable clock for TTL/expiry behavior. Defaults to Date.now. */
    clock?: () => number;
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
        || status === 'expired';
};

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
    private readonly taskTtlMs: number;
    private readonly defaultWaitTimeoutMs: number;
    private readonly pollIntervalMs: number;
    private readonly clock: () => number;
    private readonly inflight = new Map<string, { controller: AbortController }>();

    constructor(options: QrpcTaskRegistryOptions = {}) {
        this.clock = options.clock ?? (() => Date.now());
        const defaultStore = new InMemoryTaskStore(this.clock);
        this.store = options.store ?? defaultStore;
        this.scopedStore = options.scopedStore
            ?? (hasScopedStoreMethods(this.store) ? this.store as unknown as QrpcScopedTaskStore : undefined);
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

    public get scopedTaskStore(): QrpcScopedTaskStore | undefined {
        return this.scopedStore;
    }

    public isTaskExpired(record: QrpcTaskRecord): boolean {
        return record.expiresAt !== undefined && record.expiresAt <= this.now();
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
            if (this.isTaskExpired(record)) {
                throw taskExpired(record.taskId);
            }
            call.taskId = record.taskId;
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
                || !taskDigestsEqual(begun.digest ?? existing.digest, digest)) {
                throw idempotencyConflict();
            }
            if (this.isTaskExpired(existing)) {
                throw taskExpired(existing.taskId);
            }
            call.taskId = existing.taskId;
            markCallReplayed(call);
            return this.replayOrWaitScoped(scope, existing, call, runtime);
        }

        const created = begun.record ?? record;
        call.taskId = created.taskId;

        const controller = new AbortController();
        const key = this.inflightKey(scope, created.taskId);
        this.inflight.set(key, { controller });
        const externalSignal = call.signal;
        if (externalSignal) {
            if (externalSignal.aborted) {
                controller.abort();
            } else {
                externalSignal.addEventListener('abort', () => controller.abort());
            }
        }
        call.signal = controller.signal;

        let current = created;
        try {
            const running = await scoped.update(
                scope,
                created.taskId,
                { expectedVersion: current.version, expectedStatuses: ['queued'] },
                { status: 'running' },
            );
            if (running) {
                current = running;
            }

            const response = await executor();

            if (controller.signal.aborted) {
                const error: QrpcErrorInfo = {
                    code: QrpcErrorCode.CANCELLED,
                    message: 'Task cancelled.',
                    origin: 'remote',
                };
                await this.finishScoped(scope, created.taskId, current.version, 'cancelled', { error });
                return { isErr: true, error };
            }

            if (response.isErr) {
                await this.finishScoped(scope, created.taskId, current.version, 'failed', { error: response.error });
            } else {
                await this.finishScoped(scope, created.taskId, current.version, 'succeeded', { result: response.remoteReturned });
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
            await this.finishScoped(scope, created.taskId, current.version, 'failed', { error });
            return { isErr: true, error };
        } finally {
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

        const waited = await this.waitScoped(scope, record.taskId, this.waitTimeout(call));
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
        await this.store.update(taskId, {
            status,
            expiresAt: this.now() + this.taskTtlMs,
            ...patch,
        });
    }

    private async finishScoped(
        scope: string,
        taskId: string,
        expectedVersion: number | undefined,
        status: QrpcTaskStatus,
        patch: Partial<QrpcTaskRecord>,
    ): Promise<QrpcTaskRecord | undefined> {
        const scoped = this.scopedStore!;
        return scoped.update(
            scope,
            taskId,
            { expectedVersion },
            {
                status,
                expiresAt: this.now() + this.taskTtlMs,
                ...patch,
            },
        );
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

    public async cancelScoped(scope: string, taskId: string): Promise<QrpcTaskRecord> {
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
        if (isTerminal(record.status)) {
            return record;
        }
        const inflight = this.inflight.get(this.inflightKey(scope, taskId));
        if (inflight) {
            inflight.controller.abort();
        }
        const error: QrpcErrorInfo = {
            code: QrpcErrorCode.CANCELLED,
            message: 'Task cancelled.',
            origin: 'remote',
        };
        const updated = await scoped.update(
            scope,
            taskId,
            { expectedVersion: record.version, expectedStatuses: ['queued', 'running'] },
            {
                status: 'cancelled',
                expiresAt: this.now() + this.taskTtlMs,
                error,
            },
        );
        return updated ?? (await scoped.get(scope, taskId))!;
    }

    public async wait(taskId: string, timeoutMs?: number, owner?: string): Promise<QrpcTaskRecord> {
        const waitMs = timeoutMs ?? this.defaultWaitTimeoutMs;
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
                throw new QrpcError({
                    code: QrpcErrorCode.TIMEOUT,
                    message: `Task '${taskId}' wait timeout after ${waitMs}ms.`,
                    origin: 'remote',
                });
            }
            await delay(this.pollIntervalMs);
        }
    }

    public async waitScoped(scope: string, taskId: string, timeoutMs?: number): Promise<QrpcTaskRecord> {
        const scoped = this.scopedStore;
        if (!scoped) {
            throw new QrpcError({
                code: QrpcErrorCode.INTERNAL_ERROR,
                message: 'Scoped task store is required in protected mode.',
                origin: 'remote',
            });
        }
        const waitMs = timeoutMs ?? this.defaultWaitTimeoutMs;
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

    async get(taskId: string): Promise<QrpcTaskView> {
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
        return toTaskView(await this.registry.cancelScoped(scope, taskId));
    }

    async wait(taskId: string, timeoutMs?: number): Promise<QrpcTaskView> {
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
