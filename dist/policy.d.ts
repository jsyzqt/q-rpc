import type { QrpcCallContext, QrpcCallKind, QrpcDispatcher, rpcRequest } from './interfaces';
import type { QrpcTaskRecord } from './tasks';
import type { QrpcLogger } from './utils/redaction';
export type Awaitable<T> = T | Promise<T>;
export type TaskAction = 'create' | 'get' | 'getByKey' | 'wait' | 'readResult' | 'cancel' | 'replay';
export type Call<T> = Readonly<QrpcCallContext> & {
    readonly context: Readonly<T>;
    readonly kind: QrpcCallKind;
    readonly args: readonly unknown[];
};
export type TaskRef = Readonly<Pick<QrpcTaskRecord, 'taskId' | 'service' | 'method' | 'status'> & {
    scope: string;
    resourceId?: string;
}>;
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
    authorizeTask(call: Call<T>, action: TaskAction, task: TaskRef): Awaitable<void>;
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
export declare const DEFAULT_POLICY_TIMEOUT_MS = 10000;
export declare const DEFAULT_AFTER_CALL_TIMEOUT_MS = 1000;
export declare const DEFAULT_MAX_AUDIT_QUEUE = 256;
export interface QrpcAuditQueueStats {
    readonly active: number;
    readonly queued: number;
    readonly dropped: number;
    readonly failures: number;
    readonly completed: number;
}
/** Enqueue an observation hook into the policy's bounded audit queue. */
export declare const enqueueAuditHook: (policy: object, maxAuditQueue: number, task: () => Promise<void>) => {
    accepted: boolean;
    promise: Promise<void>;
};
export declare const getPolicyAuditQueueStats: (policy: object) => QrpcAuditQueueStats | undefined;
/**
 * Validate and normalize policy options. Protected deployments must configure
 * both a ServerPolicy and a TaskPolicy; configuring only one fails fast.
 */
export declare const validatePolicyOptions: (options: QrpcPolicyOptions<any, any>, dispatcher?: QrpcDispatcher) => QrpcPolicyValidationResult;
/** Create an immutable snapshot of a server-built identity context. */
export declare const snapshotContext: <T>(value: T) => Readonly<T>;
type InternalCall = QrpcCallContext & {
    context?: any;
    kind?: QrpcCallKind;
    args?: readonly unknown[];
};
/** Build the frozen view passed to policy hooks. */
export declare const buildPolicyCall: <T>(call: InternalCall, context: Readonly<T>, kind: QrpcCallKind, args: readonly unknown[]) => Call<T>;
/** Run a policy hook with a bounded wait. Late settlement is ignored safely. */
export declare const runPolicyHook: <T>(label: string, timeoutMs: number, invoke: () => Awaitable<T>) => Promise<T>;
export {};
//# sourceMappingURL=policy.d.ts.map