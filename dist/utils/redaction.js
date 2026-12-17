"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.emitQrpcLog = exports.sanitizeErrorInfo = exports.sanitizeValue = exports.redactText = exports.REDACTED_VALUE = void 0;
exports.REDACTED_VALUE = '[REDACTED]';
const MAX_STRING_LENGTH = 500;
const MAX_DEPTH = 6;
const SENSITIVE_KEY = /(authorization|cookie|set-cookie|token|secret|password|passwd|api[-_]?key|credential|header|signature|session)/i;
const isBinaryValue = (value) => {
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
const binaryLength = (value) => {
    if (typeof value.byteLength === 'number') {
        return value.byteLength;
    }
    if (typeof value.size === 'number') {
        return value.size;
    }
    return 0;
};
/** Remove common credential patterns and stack traces from strings. */
const redactText = (input) => {
    let out = String(input);
    // Stack lines from Error.stack / serialized errors.
    out = out.replace(/\n\s+at\s+[^\n]*/g, '');
    out = out.replace(/\\n\s+at\s+[^"\\]*/g, '');
    out = out.replace(/"stack"\s*:\s*"(?:[^"\\]|\\.)*"/g, '"stack":"[REDACTED]"');
    // Common credential shapes.
    out = out.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, `$1 ${exports.REDACTED_VALUE}`);
    out = out.replace(/\b(token|secret|password|passwd|api[-_]?key|authorization|session|cookie)\b(\s*[:=]\s*)("[^"]*"|[^\s,;]+)/gi, `$1$2${exports.REDACTED_VALUE}`);
    out = out.replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, exports.REDACTED_VALUE);
    if (out.length > MAX_STRING_LENGTH) {
        out = `${out.slice(0, MAX_STRING_LENGTH)}…[truncated]`;
    }
    return out;
};
exports.redactText = redactText;
/**
 * Produce a log/response-safe representation of arbitrary values. Sensitive
 * keys are redacted, binary bodies replaced with descriptors, stacks removed.
 */
const sanitizeValue = (value, options = {}, depth = 0, seen) => {
    var _a, _b, _c;
    const maxDepth = (_a = options.maxDepth) !== null && _a !== void 0 ? _a : MAX_DEPTH;
    const redactKeys = (_b = options.redactKeys) !== null && _b !== void 0 ? _b : true;
    if (value === null || value === undefined) {
        return value;
    }
    if (typeof value === 'string') {
        return (0, exports.redactText)(value);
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
    const activeSeen = seen !== null && seen !== void 0 ? seen : new WeakSet();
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
                message: (0, exports.redactText)((_c = value.message) !== null && _c !== void 0 ? _c : ''),
            };
        }
        if (Array.isArray(value)) {
            return value.map(item => (0, exports.sanitizeValue)(item, options, depth + 1, activeSeen));
        }
        if (value instanceof Map) {
            const out = {};
            for (const [key, item] of value.entries()) {
                const keyName = redactKeys && SENSITIVE_KEY.test(String(key)) ? exports.REDACTED_VALUE : String(key);
                out[keyName] = (0, exports.sanitizeValue)(item, options, depth + 1, activeSeen);
            }
            return out;
        }
        if (value instanceof Set) {
            return [...value.values()].map(item => (0, exports.sanitizeValue)(item, options, depth + 1, activeSeen));
        }
        if (typeof value === 'object') {
            const out = {};
            for (const key of Object.keys(value)) {
                if (redactKeys && SENSITIVE_KEY.test(key)) {
                    out[key] = exports.REDACTED_VALUE;
                }
                else {
                    out[key] = (0, exports.sanitizeValue)(value[key], options, depth + 1, activeSeen);
                }
            }
            return out;
        }
        return (0, exports.redactText)(String(value));
    }
    finally {
        activeSeen.delete(value);
    }
};
exports.sanitizeValue = sanitizeValue;
/** Sanitize a QrpcErrorInfo for an outward-facing RPC/HTTP response. */
const sanitizeErrorInfo = (info) => {
    const result = {
        code: info.code,
        message: (0, exports.redactText)(info.message),
        origin: info.origin,
    };
    if (info.data !== undefined) {
        result.data = (0, exports.sanitizeValue)(info.data, { redactKeys: true, maxDepth: 4 });
    }
    return result;
};
exports.sanitizeErrorInfo = sanitizeErrorInfo;
/** Emit a sanitized structured log event; logger failures never propagate. */
const emitQrpcLog = (logger, level, message, fields) => {
    if (!logger) {
        return;
    }
    try {
        logger({
            level,
            message: (0, exports.redactText)(message),
            fields: fields ? (0, exports.sanitizeValue)(fields, { redactKeys: true, maxDepth: 5 }) : undefined,
        });
    }
    catch (e) {
        // Logging must never change business behavior.
    }
};
exports.emitQrpcLog = emitQrpcLog;
//# sourceMappingURL=redaction.js.map