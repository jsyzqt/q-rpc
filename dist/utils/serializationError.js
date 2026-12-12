"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.serializationError = void 0;
const isError = (e) => {
    return e instanceof Error
        || (!!e && typeof e.message === 'string' && typeof e.stack === 'string');
};
const defaultIncludeStack = () => {
    try {
        return !(typeof process !== 'undefined' && process.env && process.env.NODE_ENV === 'production');
    }
    catch (e) {
        return true;
    }
};
/**
 * Serialize any thrown value into a string. Always returns a string, so falsy
 * throws (undefined/null/0/false) never become a missing `remoteThrowed` field.
 * Stack traces are omitted in production to avoid leaking server internals.
 */
const serializationError = (e, options) => {
    var _a, _b;
    if (e === undefined || e === null) {
        return `Remote call failed with ${String(e)}.`;
    }
    if (isError(e)) {
        const includeStack = (_a = options === null || options === void 0 ? void 0 : options.includeStack) !== null && _a !== void 0 ? _a : defaultIncludeStack();
        const propertyNames = Object.getOwnPropertyNames(e)
            .filter(name => name !== 'stack' || includeStack);
        try {
            return JSON.stringify(e, propertyNames);
        }
        catch (serializationFailure) {
            return String((_b = e.message) !== null && _b !== void 0 ? _b : e);
        }
    }
    if (typeof e === 'string') {
        return e || 'Remote call failed with an empty error.';
    }
    try {
        const serialized = JSON.stringify(e);
        return serialized === undefined ? String(e) : serialized;
    }
    catch (serializationFailure) {
        return String(e);
    }
};
exports.serializationError = serializationError;
//# sourceMappingURL=serializationError.js.map