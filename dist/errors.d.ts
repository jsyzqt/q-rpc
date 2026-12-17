export type QrpcErrorOrigin = 'local' | 'remote' | 'transport' | 'protocol';
/**
 * Numeric error taxonomy. Ranges:
 * - 1xxx: protocol / request / method
 * - 2xxx: authentication / authorization
 * - 3xxx: connection / timeout / availability
 * - 4xxx: codec / framing / payload
 * - 5xxx+: business / internal
 */
export declare const QrpcErrorCode: {
    readonly INVALID_REQUEST: 1000;
    readonly UNSUPPORTED_VERSION: 1001;
    readonly METHOD_NOT_FOUND: 1002;
    readonly SERVICE_NOT_FOUND: 1003;
    readonly DUPLICATE_REQUEST_ID: 1004;
    readonly CANCELLED: 1005;
    readonly TASK_NOT_FOUND: 1006;
    readonly TASK_EXPIRED: 1007;
    readonly TASK_NOT_CANCELLABLE: 1008;
    readonly TASK_IN_PROGRESS: 1009;
    readonly IDEMPOTENCY_CONFLICT: 1010;
    readonly TASK_STATE_UNKNOWN: 1011;
    readonly UNAUTHORIZED: 2000;
    readonly FORBIDDEN: 2001;
    readonly TIMEOUT: 3000;
    readonly CONNECTION_CLOSED: 3001;
    readonly CONNECTION_FAILED: 3002;
    readonly OVERLOADED: 3003;
    readonly HTTP_ERROR: 3004;
    readonly SERIALIZATION_ERROR: 4000;
    readonly INVALID_FRAME: 4001;
    readonly INVALID_RESPONSE: 4002;
    readonly INTERNAL_ERROR: 5000;
};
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
export declare class QrpcError extends Error {
    readonly code: number;
    readonly origin: QrpcErrorOrigin;
    readonly requestId?: string;
    readonly data?: any;
    constructor(info: QrpcErrorOptions, requestId?: string);
    toInfo(): QrpcErrorInfo;
}
/** Map an error code to a suitable HTTP status code. */
export declare const httpStatusForError: (code: number) => number;
//# sourceMappingURL=errors.d.ts.map