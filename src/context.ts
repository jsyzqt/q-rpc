import type { QrpcCallContext } from './interfaces';

// Shared global symbols keep context markers recognizable even if a consumer
// mixes separately bundled copies of the library.
const CALL_CONTEXT_MARKER = Symbol.for('qrpc.callContext');
const CALL_REPLAYED_MARKER = Symbol.for('qrpc.callReplayed');
const CALL_POLICY_RUNTIME_MARKER = Symbol.for('qrpc.callPolicyRuntime');

export interface QrpcCallPolicyRuntime {
    taskPolicy?: any;
    timeoutMs?: number;
}

/** Mark a structured call context so parseMethod can separate it from business args. */
export const markCallContext = (context: QrpcCallContext): QrpcCallContext => {
    Object.defineProperty(context, CALL_CONTEXT_MARKER, {
        value: true,
        enumerable: false,
    });
    return context;
};

export const isQrpcCallContext = (value: any): value is QrpcCallContext => {
    return !!value
        && typeof value === 'object'
        && (value as any)[CALL_CONTEXT_MARKER] === true;
};

/** Mark a call whose response comes from an existing idempotent/task record. */
export const markCallReplayed = (context: QrpcCallContext): void => {
    Object.defineProperty(context, CALL_REPLAYED_MARKER, {
        value: true,
        enumerable: false,
        configurable: true,
    });
};

export const isCallReplayed = (context: QrpcCallContext | undefined): boolean => {
    return !!context && (context as any)[CALL_REPLAYED_MARKER] === true;
};

/** Attach the per-request policy runtime used by task operations. */
export const setCallPolicyRuntime = (
    context: QrpcCallContext,
    runtime: QrpcCallPolicyRuntime,
): void => {
    Object.defineProperty(context, CALL_POLICY_RUNTIME_MARKER, {
        value: runtime,
        enumerable: false,
        configurable: true,
    });
};

export const getCallPolicyRuntime = (
    context: QrpcCallContext | undefined,
): QrpcCallPolicyRuntime | undefined => {
    return context ? (context as any)[CALL_POLICY_RUNTIME_MARKER] : undefined;
};
