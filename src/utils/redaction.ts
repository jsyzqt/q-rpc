import type { QrpcErrorInfo } from '../errors';

export const REDACTED_VALUE = '[REDACTED]';
const MAX_STRING_LENGTH = 500;
const MAX_DEPTH = 6;

const SENSITIVE_KEY = /(authorization|cookie|set-cookie|token|secret|password|passwd|api[-_]?key|credential|header|signature|session)/i;

const isBinaryValue = (value: any): boolean => {
    if (value === null || value === undefined) {
        return false;
    }
    if (typeof ArrayBuffer !== 'undefined' && value instanceof ArrayBuffer) {
        return true;
    }
    if (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView(value)) {
        return true;
    }
    if (typeof Blob !== 'undefined' && value instanceof Blob) {
        return true;
    }
    return false;
};

const binaryLength = (value: any): number => {
    if (typeof value.byteLength === 'number') {
        return value.byteLength;
    }
    if (typeof value.size === 'number') {
        return value.size;
    }
    return 0;
};

/** Remove common credential patterns and stack traces from strings. */
export const redactText = (input: string): string => {
    let out = String(input);
    // Stack lines from Error.stack / serialized errors.
    out = out.replace(/\n\s+at\s+[^\n]*/g, '');
    out = out.replace(/\\n\s+at\s+[^"\\]*/g, '');
    out = out.replace(/"stack"\s*:\s*"(?:[^"\\]|\\.)*"/g, '"stack":"[REDACTED]"');
    // Common credential shapes.
    out = out.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, `$1 ${REDACTED_VALUE}`);
    out = out.replace(
        /\b(token|secret|password|passwd|api[-_]?key|authorization|session|cookie)\b(\s*[:=]\s*)("[^"]*"|[^\s,;]+)/gi,
        `$1$2${REDACTED_VALUE}`,
    );
    out = out.replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, REDACTED_VALUE);
    if (out.length > MAX_STRING_LENGTH) {
        out = `${out.slice(0, MAX_STRING_LENGTH)}…[truncated]`;
    }
    return out;
};

export interface SanitizeOptions {
    maxDepth?: number;
    /** Strip sensitive fields recursively (default true). */
    redactKeys?: boolean;
}

/**
 * Produce a log/response-safe representation of arbitrary values. Sensitive
 * keys are redacted, binary bodies replaced with descriptors, stacks removed.
 */
export const sanitizeValue = (value: any, options: SanitizeOptions = {}, depth = 0, seen?: WeakSet<object>): any => {
    const maxDepth = options.maxDepth ?? MAX_DEPTH;
    const redactKeys = options.redactKeys ?? true;
    if (value === null || value === undefined) {
        return value;
    }
    if (typeof value === 'string') {
        return redactText(value);
    }
    if (typeof value === 'number' || typeof value === 'boolean') {
        return value;
    }
    if (typeof value === 'bigint') {
        return value.toString();
    }
    if (typeof value === 'symbol' || typeof value === 'function') {
        return '[Unserializable]';
    }
    if (isBinaryValue(value)) {
        return `[Binary ${binaryLength(value)} bytes]`;
    }
    if (depth >= maxDepth) {
        return '[MaxDepth]';
    }
    const activeSeen = seen ?? new WeakSet<object>();
    if (activeSeen.has(value)) {
        return '[Circular]';
    }
    activeSeen.add(value);
    try {
        if (value instanceof Date) {
            return value.toISOString();
        }
        if (value instanceof RegExp) {
            return String(value);
        }
        if (value instanceof Error) {
            return {
                name: value.name,
                message: redactText(value.message ?? ''),
            };
        }
        if (Array.isArray(value)) {
            return value.map(item => sanitizeValue(item, options, depth + 1, activeSeen));
        }
        if (value instanceof Map) {
            const out: Record<string, any> = {};
            for (const [key, item] of value.entries()) {
                const keyName = redactKeys && SENSITIVE_KEY.test(String(key)) ? REDACTED_VALUE : String(key);
                out[keyName] = sanitizeValue(item, options, depth + 1, activeSeen);
            }
            return out;
        }
        if (value instanceof Set) {
            return [...value.values()].map(item => sanitizeValue(item, options, depth + 1, activeSeen));
        }
        if (typeof value === 'object') {
            const out: Record<string, any> = {};
            for (const key of Object.keys(value)) {
                if (redactKeys && SENSITIVE_KEY.test(key)) {
                    out[key] = REDACTED_VALUE;
                } else {
                    out[key] = sanitizeValue(value[key], options, depth + 1, activeSeen);
                }
            }
            return out;
        }
        return redactText(String(value));
    } finally {
        activeSeen.delete(value);
    }
};

/** Sanitize a QrpcErrorInfo for an outward-facing RPC/HTTP response. */
export const sanitizeErrorInfo = (info: QrpcErrorInfo): QrpcErrorInfo => {
    const result: QrpcErrorInfo = {
        code: info.code,
        message: redactText(info.message),
        origin: info.origin,
    };
    if (info.data !== undefined) {
        result.data = sanitizeValue(info.data, { redactKeys: true, maxDepth: 4 });
    }
    return result;
};

export interface QrpcLogEvent {
    level: 'debug' | 'info' | 'warn' | 'error';
    message: string;
    fields?: Record<string, unknown>;
}

export type QrpcLogger = (event: QrpcLogEvent) => void;

/** Emit a sanitized structured log event; logger failures never propagate. */
export const emitQrpcLog = (
    logger: QrpcLogger | undefined,
    level: QrpcLogEvent['level'],
    message: string,
    fields?: Record<string, unknown>,
): void => {
    if (!logger) {
        return;
    }
    try {
        logger({
            level,
            message: redactText(message),
            fields: fields ? sanitizeValue(fields, { redactKeys: true, maxDepth: 5 }) as Record<string, unknown> : undefined,
        });
    } catch (e) {
        // Logging must never change business behavior.
    }
};
