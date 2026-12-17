import type { QrpcErrorInfo } from '../errors';
export declare const REDACTED_VALUE = "[REDACTED]";
/** Remove common credential patterns and stack traces from strings. */
export declare const redactText: (input: string) => string;
export interface SanitizeOptions {
    maxDepth?: number;
    /** Strip sensitive fields recursively (default true). */
    redactKeys?: boolean;
}
/**
 * Produce a log/response-safe representation of arbitrary values. Sensitive
 * keys are redacted, binary bodies replaced with descriptors, stacks removed.
 */
export declare const sanitizeValue: (value: any, options?: SanitizeOptions, depth?: number, seen?: WeakSet<object>) => any;
/** Sanitize a QrpcErrorInfo for an outward-facing RPC/HTTP response. */
export declare const sanitizeErrorInfo: (info: QrpcErrorInfo) => QrpcErrorInfo;
export interface QrpcLogEvent {
    level: 'debug' | 'info' | 'warn' | 'error';
    message: string;
    fields?: Record<string, unknown>;
}
export type QrpcLogger = (event: QrpcLogEvent) => void;
/** Emit a sanitized structured log event; logger failures never propagate. */
export declare const emitQrpcLog: (logger: QrpcLogger | undefined, level: QrpcLogEvent['level'], message: string, fields?: Record<string, unknown>) => void;
//# sourceMappingURL=redaction.d.ts.map