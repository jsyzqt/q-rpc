"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isCallReplayed = exports.markCallReplayed = exports.isQrpcCallContext = exports.markCallContext = void 0;
const CALL_CONTEXT_MARKER = Symbol('qrpc.callContext');
const CALL_REPLAYED_MARKER = Symbol('qrpc.callReplayed');
/** Mark a structured call context so parseMethod can separate it from business args. */
const markCallContext = (context) => {
    Object.defineProperty(context, CALL_CONTEXT_MARKER, {
        value: true,
        enumerable: false,
    });
    return context;
};
exports.markCallContext = markCallContext;
const isQrpcCallContext = (value) => {
    return !!value
        && typeof value === 'object'
        && value[CALL_CONTEXT_MARKER] === true;
};
exports.isQrpcCallContext = isQrpcCallContext;
/** Mark a call whose response comes from an existing idempotent/task record. */
const markCallReplayed = (context) => {
    Object.defineProperty(context, CALL_REPLAYED_MARKER, {
        value: true,
        enumerable: false,
        configurable: true,
    });
};
exports.markCallReplayed = markCallReplayed;
const isCallReplayed = (context) => {
    return !!context && context[CALL_REPLAYED_MARKER] === true;
};
exports.isCallReplayed = isCallReplayed;
//# sourceMappingURL=context.js.map