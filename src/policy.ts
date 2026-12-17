import type { QrpcCallContext, QrpcCallKind, QrpcDispatcher, rpcRequest } from './interfaces';
import type { QrpcTaskRecord } from './tasks';
import type { QrpcLogger } from './utils/redaction';
import { QrpcError, QrpcErrorCode } from './errors';

export type Awaitable<T> = T | Promise<T>;

export type TaskAction =
    | 'create' | 'get' | 'getByKey' | 'wait'
    | 'readResult' | 'cancel' | 'replay';

export type Call<T> = Readonly<QrpcCallContext> & {
    readonly context: Readonly<T>;
    readonly kind: QrpcCallKind;
    readonly args: readonly unknown[];
};

export type TaskRef = Readonly<Pick<QrpcTaskRecord,
    'taskId' | 'service' | 'method' | 'status'
> & { scope: string; resourceId?: string }>;

export type Outcome = Readonly<{
    status: 'ok' | 'rejected' | 'failed' | 'cancelled';
    replayed: boolean;
    durationMs: number;
    code?: number;
}>;

export interface ServerPolicy<T = unknown, TransportInput = unknown> {
    resolveContext(input: TransportInput): Awaitable<T>;
    beforeCall(call: Call<T>): Awaitable<void>;
    afterCall?(call: Call<T>, result: Outcome): Awaitable<void>;
    /** Optional compatibility mapping for the legacy `call.user` field. */
    mapLegacyUser?(context: Readonly<T>): Awaitable<unknown>;
}

export interface TaskPolicy<T = unknown> {
    getTaskScope(call: Call<T>): Awaitable<string>;
    /** Optional server-side extraction of the task's resource identifier. */
    getTaskResourceId?(call: Call<T>): Awaitable<string | undefined>;
    authorizeTask(
        call: Call<T>,
        action: TaskAction,
        task: TaskRef,
    ): Awaitable<void>;
}

export type QrpcPolicyMode = 'disabled' | 'required';

export interface QrpcPolicyOptions<T = any, TransportInput = any> {
    policy?: ServerPolicy<T, TransportInput>;
    taskPolicy?: TaskPolicy<T>;
    policyMode?: QrpcPolicyMode;
    /** Timeout for resolveContext/beforeCall in ms. Default 10000; 0 disables. */
    policyTimeoutMs?: number;
    /** Timeout for afterCall in ms. Default 1000; 0 disables. */
    afterCallTimeoutMs?: number;
    /** Maximum queued audit/afterCall hooks. Default 256; 0 disables the bound. */
    maxAuditQueue?: number;
    /** Optional structured logger; events are sanitized before emission. */
    logger?: QrpcLogger;
}

export interface QrpcHttpPolicyInput {
    readonly transport: 'http';
    readonly req: any;
    readonly res: any;
    readonly request: Readonly<rpcRequest>;
}

export interface QrpcWsPolicyInput {
    readonly transport: 'websocket';
    readonly socket: any;
    readonly req: any;
    readonly connection: any;
    readonly connectionContext?: unknown;
    readonly request: Readonly<rpcRequest>;
    readonly kind: QrpcCallKind;
}

export interface QrpcDirectPolicyInput {
    readonly transport: string;
    readonly request: Readonly<rpcRequest>;
    readonly extra?: readonly unknown[];
    readonly kind: QrpcCallKind;
}

export interface QrpcPolicyValidationResult {
    readonly enabled: boolean;
    readonly timeoutMs: number;
    readonly afterCallTimeoutMs: number;
    readonly maxAuditQueue: number;
}

export const DEFAULT_POLICY_TIMEOUT_MS = 10000;
export const DEFAULT_AFTER_CALL_TIMEOUT_MS = 1000;
export const DEFAULT_MAX_AUDIT_QUEUE = 256;

export interface QrpcAuditQueueStats {
    readonly active: number;
    readonly queued: number;
    readonly dropped: number;
    readonly failures: number;
    readonly completed: number;
}

class BoundedAuditQueue {
    private readonly queue: Array<{
        task: () => Promise<void>;
        resolve: () => void;
        reject: (reason?: any) => void;
    }> = [];
    private active = 0;
    public dropped = 0;
    public failures = 0;
    public completed = 0;

    constructor(private readonly maxQueue: number) { }

    public enqueue(task: () => Promise<void>): { accepted: boolean; promise: Promise<void> } {
        if (this.maxQueue > 0 && this.queue.length >= this.maxQueue) {
            this.dropped++;
            return { accepted: false, promise: Promise.resolve() };
        }
        let resolve!: () => void;
        let reject!: (reason?: any) => void;
        const promise = new Promise<void>((res, rej) => {
            resolve = res;
            reject = rej;
        });
        this.queue.push({ task, resolve, reject });
        this.drain();
        return { accepted: true, promise };
    }

    public getStats(): QrpcAuditQueueStats {
        return {
            active: this.active,
            queued: this.queue.length,
            dropped: this.dropped,
            failures: this.failures,
            completed: this.completed,
        };
    }

    private drain(): void {
        if (this.active > 0) {
            return;
        }
        const next = this.queue.shift();
        if (!next) {
            return;
        }
        this.active = 1;
        Promise.resolve()
            .then(() => next.task())
            .then(
                () => {
                    this.completed++;
                    next.resolve();
                },
                error => {
                    this.failures++;
                    next.reject(error);
                },
            )
            .finally(() => {
                this.active = 0;
                this.drain();
            });
    }
}

const auditQueues = new WeakMap<object, BoundedAuditQueue>();

/** Enqueue an observation hook into the policy's bounded audit queue. */
export const enqueueAuditHook = (
    policy: object,
    maxAuditQueue: number,
    task: () => Promise<void>,
): { accepted: boolean; promise: Promise<void> } => {
    let queue = auditQueues.get(policy);
    if (!queue || (queue as any).maxQueue !== maxAuditQueue) {
        queue = new BoundedAuditQueue(maxAuditQueue);
        auditQueues.set(policy, queue);
    }
    return queue.enqueue(task);
};

export const getPolicyAuditQueueStats = (policy: object): QrpcAuditQueueStats | undefined => {
    return auditQueues.get(policy)?.getStats();
};

const assertFunction = (value: any, name: string): void => {
    if (typeof value !== 'function') {
        throw new Error(`${name} must be a function.`);
    }
};

const validateDuration = (value: number | undefined, name: string, fallback: number): number => {
    if (value === undefined) {
        return fallback;
    }
    if (!Number.isFinite(value) || value < 0) {
        throw new Error(`${name} must be a non-negative finite number.`);
    }
    return value;
};

const validateDispatcherSupport = (dispatcher: QrpcDispatcher): void => {
    const candidate = dispatcher as any;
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
export const validatePolicyOptions = (
    options: QrpcPolicyOptions<any, any>,
    dispatcher?: QrpcDispatcher,
): QrpcPolicyValidationResult => {
    const mode = options.policyMode ?? 'disabled';
    if (mode !== 'disabled' && mode !== 'required') {
        throw new Error(`Unsupported policyMode '${String(mode)}'.`);
    }

    const hasPolicy = options.policy !== undefined;
    const hasTaskPolicy = options.taskPolicy !== undefined;
    if (mode === 'required' || hasPolicy || hasTaskPolicy) {
        if (!hasPolicy || !hasTaskPolicy) {
            throw new Error('Protected mode requires both policy and taskPolicy.');
        }
        const policy = options.policy!;
        assertFunction(policy.resolveContext, 'policy.resolveContext');
        assertFunction(policy.beforeCall, 'policy.beforeCall');
        if (policy.afterCall !== undefined) {
            assertFunction(policy.afterCall, 'policy.afterCall');
        }
        if (policy.mapLegacyUser !== undefined) {
            assertFunction(policy.mapLegacyUser, 'policy.mapLegacyUser');
        }
        if (options.logger !== undefined) {
            assertFunction(options.logger, 'logger');
        }

        const taskPolicy = options.taskPolicy!;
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
        timeoutMs: validateDuration(options.policyTimeoutMs, 'policyTimeoutMs', DEFAULT_POLICY_TIMEOUT_MS),
        afterCallTimeoutMs: validateDuration(
            options.afterCallTimeoutMs,
            'afterCallTimeoutMs',
            DEFAULT_AFTER_CALL_TIMEOUT_MS,
        ),
        maxAuditQueue: validateDuration(
            options.maxAuditQueue,
            'maxAuditQueue',
            DEFAULT_MAX_AUDIT_QUEUE,
        ),
    };
};

const cloneAndFreeze = (value: any, seen: WeakMap<object, any>): any => {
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
    const out: any = isArray ? [] : {};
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
export const snapshotContext = <T>(value: T): Readonly<T> => {
    if (value === null || typeof value !== 'object') {
        return value as any;
    }
    return cloneAndFreeze(value, new WeakMap<object, any>()) as Readonly<T>;
};

type InternalCall = QrpcCallContext & {
    context?: any;
    kind?: QrpcCallKind;
    args?: readonly unknown[];
};

/** Build the frozen view passed to policy hooks. */
export const buildPolicyCall = <T>(
    call: InternalCall,
    context: Readonly<T>,
    kind: QrpcCallKind,
    args: readonly unknown[],
): Call<T> => {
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
    return Object.freeze(view) as Call<T>;
};

/** Run a policy hook with a bounded wait. Late settlement is ignored safely. */
export const runPolicyHook = <T>(
    label: string,
    timeoutMs: number,
    invoke: () => Awaitable<T>,
): Promise<T> => {
    return new Promise<T>((resolve, reject) => {
        let settled = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const finish = (callback: () => void): void => {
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
                finish(() => reject(new QrpcError({
                    code: QrpcErrorCode.TIMEOUT,
                    message: `Policy ${label} timed out.`,
                    origin: 'remote',
                })));
            }, timeoutMs);
        }
        let result: Awaitable<T>;
        try {
            result = invoke();
        } catch (e) {
            finish(() => reject(e));
            return;
        }
        Promise.resolve(result).then(
            value => finish(() => resolve(value)),
            error => finish(() => reject(error)),
        );
    });
};
