import type { QrpcCallContext } from './interfaces';

const CALL_CONTEXT_MARKER = Symbol('qrpc.callContext');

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
