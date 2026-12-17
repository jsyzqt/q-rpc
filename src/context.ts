import type { QrpcCallContext } from './interfaces';

const CALL_CONTEXT_MARKER = Symbol('qrpc.callContext');
const CALL_REPLAYED_MARKER = Symbol('qrpc.callReplayed');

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
