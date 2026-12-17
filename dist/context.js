"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getCallPolicyRuntime = exports.setCallPolicyRuntime = exports.isCallReplayed = exports.markCallReplayed = exports.isQrpcCallContext = exports.markCallContext = void 0;
// Shared global symbols keep context markers recognizable even if a consumer
// mixes separately bundled copies of the library.
const CALL_CONTEXT_MARKER = Symbol.for('qrpc.callContext');
const CALL_REPLAYED_MARKER = Symbol.for('qrpc.callReplayed');
const CALL_POLICY_RUNTIME_MARKER = Symbol.for('qrpc.callPolicyRuntime');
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
/** Attach the per-request policy runtime used by task operations. */
const setCallPolicyRuntime = (context, runtime) => {
    Object.defineProperty(context, CALL_POLICY_RUNTIME_MARKER, {
        value: runtime,
        enumerable: false,
        configurable: true,
    });
};
exports.setCallPolicyRuntime = setCallPolicyRuntime;
const getCallPolicyRuntime = (context) => {
    return context ? context[CALL_POLICY_RUNTIME_MARKER] : undefined;
};
exports.getCallPolicyRuntime = getCallPolicyRuntime;
//# sourceMappingURL=context.js.map