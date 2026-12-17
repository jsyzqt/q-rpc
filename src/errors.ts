export type QrpcErrorOrigin = 'local' | 'remote' | 'transport' | 'protocol';

/**
 * Numeric error taxonomy. Ranges:
 * - 1xxx: protocol / request / method
 * - 2xxx: authentication / authorization
 * - 3xxx: connection / timeout / availability
 * - 4xxx: codec / framing / payload
 * - 5xxx+: business / internal
 */
export const QrpcErrorCode = {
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
} as const;

export interface QrpcErrorInfo {
    code: number;
    message: string;
    origin: QrpcErrorOrigin;
    data?: any;
}

export interface QrpcErrorOptions {
    code: number;
    message: string;
    origin?: QrpcErrorOrigin;
    data?: any;
}

export class QrpcError extends Error {
    public readonly code: number;
    public readonly origin: QrpcErrorOrigin;
    public readonly requestId?: string;
    public readonly data?: any;

    constructor(info: QrpcErrorOptions, requestId?: string) {
        super(info.message);
        this.name = 'QrpcError';
        this.code = info.code;
        this.origin = info.origin ?? 'local';
        this.requestId = requestId;
        this.data = info.data;
    }

    public toInfo(): QrpcErrorInfo {
        return {
            code: this.code,
            message: this.message,
            origin: this.origin,
            data: this.data,
        };
    }
}

/** Map an error code to a suitable HTTP status code. */
export const httpStatusForError = (code: number): number => {
    switch (code) {
        case QrpcErrorCode.INVALID_REQUEST:
        case QrpcErrorCode.UNSUPPORTED_VERSION:
            return 400;
        case QrpcErrorCode.CANCELLED:
            return 409;
        case QrpcErrorCode.TASK_NOT_FOUND:
            return 404;
        case QrpcErrorCode.TASK_EXPIRED:
            return 410;
        case QrpcErrorCode.TASK_NOT_CANCELLABLE:
        case QrpcErrorCode.TASK_IN_PROGRESS:
        case QrpcErrorCode.IDEMPOTENCY_CONFLICT:
        case QrpcErrorCode.TASK_STATE_UNKNOWN:
            return 409;
        case QrpcErrorCode.METHOD_NOT_FOUND:
        case QrpcErrorCode.SERVICE_NOT_FOUND:
            return 404;
        case QrpcErrorCode.DUPLICATE_REQUEST_ID:
            return 409;
        case QrpcErrorCode.UNAUTHORIZED:
            return 401;
        case QrpcErrorCode.FORBIDDEN:
            return 403;
        case QrpcErrorCode.TIMEOUT:
            return 504;
        case QrpcErrorCode.CONNECTION_CLOSED:
        case QrpcErrorCode.CONNECTION_FAILED:
        case QrpcErrorCode.OVERLOADED:
            return 503;
        case QrpcErrorCode.HTTP_ERROR:
            return 502;
        default:
            if (code >= 4000 && code < 5000) {
                return 400;
            }
            return 500;
    }
};
