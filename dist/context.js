"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isQrpcCallContext = exports.markCallContext = void 0;
const CALL_CONTEXT_MARKER = Symbol('qrpc.callContext');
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
//# sourceMappingURL=context.js.map