"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.httpStatusForError = exports.QrpcError = exports.QrpcErrorCode = void 0;
/**
 * Numeric error taxonomy. Ranges:
 * - 1xxx: protocol / request / method
 * - 2xxx: authentication / authorization
 * - 3xxx: connection / timeout / availability
 * - 4xxx: codec / framing / payload
 * - 5xxx+: business / internal
 */
exports.QrpcErrorCode = {
    INVALID_REQUEST: 1000,
    UNSUPPORTED_VERSION: 1001,
    METHOD_NOT_FOUND: 1002,
    SERVICE_NOT_FOUND: 1003,
    DUPLICATE_REQUEST_ID: 1004,
    CANCELLED: 1005,
    TASK_NOT_FOUND: 1006,
    TASK_EXPIRED: 1007,
    TASK_NOT_CANCELLABLE: 1008,
    TASK_IN_PROGRESS: 1009,
    IDEMPOTENCY_CONFLICT: 1010,
    TASK_STATE_UNKNOWN: 1011,
    UNAUTHORIZED: 2000,
    FORBIDDEN: 2001,
    TIMEOUT: 3000,
    CONNECTION_CLOSED: 3001,
    CONNECTION_FAILED: 3002,
    OVERLOADED: 3003,
    HTTP_ERROR: 3004,
    SERIALIZATION_ERROR: 4000,
    INVALID_FRAME: 4001,
    INVALID_RESPONSE: 4002,
    INTERNAL_ERROR: 5000,
};
class QrpcError extends Error {
    constructor(info, requestId) {
        var _a;
        super(info.message);
        this.name = 'QrpcError';
        this.code = info.code;
        this.origin = (_a = info.origin) !== null && _a !== void 0 ? _a : 'local';
        this.requestId = requestId;
        this.data = info.data;
    }
    toInfo() {
        return {
            code: this.code,
            message: this.message,
            origin: this.origin,
            data: this.data,
        };
    }
}
exports.QrpcError = QrpcError;
/** Map an error code to a suitable HTTP status code. */
const httpStatusForError = (code) => {
    switch (code) {
        case exports.QrpcErrorCode.INVALID_REQUEST:
        case exports.QrpcErrorCode.UNSUPPORTED_VERSION:
            return 400;
        case exports.QrpcErrorCode.CANCELLED:
            return 409;
        case exports.QrpcErrorCode.TASK_NOT_FOUND:
            return 404;
        case exports.QrpcErrorCode.TASK_EXPIRED:
            return 410;
        case exports.QrpcErrorCode.TASK_NOT_CANCELLABLE:
        case exports.QrpcErrorCode.TASK_IN_PROGRESS:
        case exports.QrpcErrorCode.IDEMPOTENCY_CONFLICT:
        case exports.QrpcErrorCode.TASK_STATE_UNKNOWN:
            return 409;
        case exports.QrpcErrorCode.METHOD_NOT_FOUND:
        case exports.QrpcErrorCode.SERVICE_NOT_FOUND:
            return 404;
        case exports.QrpcErrorCode.DUPLICATE_REQUEST_ID:
            return 409;
        case exports.QrpcErrorCode.UNAUTHORIZED:
            return 401;
        case exports.QrpcErrorCode.FORBIDDEN:
            return 403;
        case exports.QrpcErrorCode.TIMEOUT:
            return 504;
        case exports.QrpcErrorCode.CONNECTION_CLOSED:
        case exports.QrpcErrorCode.CONNECTION_FAILED:
        case exports.QrpcErrorCode.OVERLOADED:
            return 503;
        case exports.QrpcErrorCode.HTTP_ERROR:
            return 502;
        default:
            if (code >= 4000 && code < 5000) {
                return 400;
            }
            return 500;
    }
};
exports.httpStatusForError = httpStatusForError;
//# sourceMappingURL=errors.js.map