"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.dispatchRequest = exports.rpcErrorResponse = void 0;
const serializationError_1 = require("../utils/serializationError");
/** Build an error response shared by all server transports. */
const rpcErrorResponse = (e, errMsg = 'Error occours when handling request data.') => ({
    isErr: true,
    errCode: 1,
    errMsg,
    remoteThrowed: (0, serializationError_1.serializationError)(e),
});
exports.rpcErrorResponse = rpcErrorResponse;
/**
 * Validate and dispatch a request against a {@link qRPCServer}. Shared by the
 * HTTP and WebSocket transports so validation/dispatch logic lives in one place.
 */
const dispatchRequest = async (qrpcServer, request, ...context) => {
    try {
        qrpcServer.checkRequestType(request);
        return await qrpcServer.parseMethod(request, ...context);
    }
    catch (e) {
        return (0, exports.rpcErrorResponse)(e);
    }
};
exports.dispatchRequest = dispatchRequest;
//# sourceMappingURL=dispatch.js.map