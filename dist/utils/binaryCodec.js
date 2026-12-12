"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.toBlob = exports.restoreBinary = exports.extractBinary = exports.isBinaryPlaceholder = exports.isBinaryData = exports.BINARY_PLACEHOLDER_PREFIX = void 0;
const random_id_1 = require("./random-id");
exports.BINARY_PLACEHOLDER_PREFIX = '__qrpc_binary_data_id_';
/**
 * Detect a value that carries raw binary data. Works both in browsers and Node:
 * ArrayBuffer, any typed array / DataView / Node Buffer, Blob / File.
 */
const isBinaryData = (value) => {
    if (value === null || value === undefined) {
        return false;
    }
    if (value instanceof ArrayBuffer) {
        return true;
    }
    if (ArrayBuffer.isView(value)) {
        return true;
    }
    if (typeof Blob !== 'undefined' && value instanceof Blob) {
        return true;
    }
    return false;
};
exports.isBinaryData = isBinaryData;
const isBinaryPlaceholder = (value) => {
    return typeof value === 'string' && value.startsWith(exports.BINARY_PLACEHOLDER_PREFIX);
};
exports.isBinaryPlaceholder = isBinaryPlaceholder;
const isPlainObject = (value) => {
    if (value === null || typeof value !== 'object') {
        return false;
    }
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
};
// Assign an own property without triggering the `__proto__` accessor, which
// prevents prototype pollution from client-controlled keys.
const assignOwn = (target, key, value) => {
    Object.defineProperty(target, key, {
        value,
        enumerable: true,
        configurable: true,
        writable: true,
    });
};
// Objects we leave untouched: JSON already knows how to represent them, or their
// internals are not enumerable. Map/Set are encoded explicitly below.
const isPassthroughObject = (value) => {
    return value instanceof Date
        || value instanceof RegExp
        || value instanceof Error
        || typeof value.toJSON === 'function';
};
const MAP_TAG = '__qrpc_encoded_map__';
const SET_TAG = '__qrpc_encoded_set__';
const walkExtract = (value, binaries, seen) => {
    if ((0, exports.isBinaryData)(value)) {
        const id = `${exports.BINARY_PLACEHOLDER_PREFIX}${(0, random_id_1.getUniqueID)()}`;
        binaries.push({ id, data: value });
        return id;
    }
    if (Array.isArray(value)) {
        if (seen.has(value)) {
            throw new Error('Cannot serialize a circular structure.');
        }
        seen.add(value);
        const out = value.map(v => walkExtract(v, binaries, seen));
        seen.delete(value);
        return out;
    }
    if (value instanceof Map) {
        if (seen.has(value)) {
            throw new Error('Cannot serialize a circular structure.');
        }
        seen.add(value);
        const entries = [...value.entries()].map(([key, item]) => [
            walkExtract(key, binaries, seen),
            walkExtract(item, binaries, seen),
        ]);
        seen.delete(value);
        return { [MAP_TAG]: entries };
    }
    if (value instanceof Set) {
        if (seen.has(value)) {
            throw new Error('Cannot serialize a circular structure.');
        }
        seen.add(value);
        const values = [...value.values()].map(item => walkExtract(item, binaries, seen));
        seen.delete(value);
        return { [SET_TAG]: values };
    }
    // Recurse into any object with enumerable own properties (including class
    // instances), so binary fields nested inside them are extracted too.
    if (value !== null && typeof value === 'object' && !isPassthroughObject(value)) {
        if (seen.has(value)) {
            throw new Error('Cannot serialize a circular structure.');
        }
        seen.add(value);
        const out = {};
        for (const key of Object.keys(value)) {
            assignOwn(out, key, walkExtract(value[key], binaries, seen));
        }
        seen.delete(value);
        return out;
    }
    return value;
};
// Cheap pre-scan: only clone when there is actually something to transform
// (binary data or Map/Set). Also validates circular structures.
const requiresTransform = (value, seen) => {
    if ((0, exports.isBinaryData)(value)) {
        return true;
    }
    if (Array.isArray(value)) {
        if (seen.has(value)) {
            throw new Error('Cannot serialize a circular structure.');
        }
        seen.add(value);
        let result = false;
        for (const item of value) {
            if (requiresTransform(item, seen)) {
                result = true;
                break;
            }
        }
        seen.delete(value);
        return result;
    }
    if (value instanceof Map || value instanceof Set) {
        return true;
    }
    if (value !== null && typeof value === 'object' && !isPassthroughObject(value)) {
        if (seen.has(value)) {
            throw new Error('Cannot serialize a circular structure.');
        }
        seen.add(value);
        let result = false;
        for (const key of Object.keys(value)) {
            if (requiresTransform(value[key], seen)) {
                result = true;
                break;
            }
        }
        seen.delete(value);
        return result;
    }
    return false;
};
/**
 * Deep-clone `input`, replacing every binary value with a string placeholder id
 * and collecting the original binary data into `binaries`. Works for arrays,
 * plain objects and class instances (enumerable properties); circular structures
 * are rejected with a clear error.
 *
 * When there is nothing to transform the original object is returned as-is, so
 * JSON-only payloads avoid a full deep clone.
 */
const extractBinary = (input) => {
    if (!requiresTransform(input, new WeakSet())) {
        return { payload: input, binaries: [] };
    }
    const binaries = [];
    const payload = walkExtract(input, binaries, new WeakSet());
    return { payload, binaries };
};
exports.extractBinary = extractBinary;
const toBinaryMap = (binaries) => {
    if (binaries instanceof Map) {
        return binaries;
    }
    const map = new Map();
    for (const item of binaries) {
        if (item && item.id !== undefined) {
            map.set(item.id, item.data);
        }
    }
    return map;
};
const walkRestore = (value, binaries) => {
    if ((0, exports.isBinaryPlaceholder)(value)) {
        return binaries.has(value) ? binaries.get(value) : value;
    }
    if (Array.isArray(value)) {
        return value.map(v => walkRestore(v, binaries));
    }
    if (isPlainObject(value)) {
        const keys = Object.keys(value);
        if (keys.length === 1 && keys[0] === MAP_TAG) {
            const entries = value[MAP_TAG];
            return new Map(entries.map(([key, item]) => [
                walkRestore(key, binaries),
                walkRestore(item, binaries),
            ]));
        }
        if (keys.length === 1 && keys[0] === SET_TAG) {
            const values = value[SET_TAG];
            return new Set(values.map(item => walkRestore(item, binaries)));
        }
        const out = {};
        for (const key of keys) {
            assignOwn(out, key, walkRestore(value[key], binaries));
        }
        return out;
    }
    return value;
};
/**
 * Deep-clone `payload`, replacing placeholder ids back with the binary values
 * supplied in `binaries`. The binary values are kept as-is (Buffer stays Buffer,
 * Blob stays Blob), so it works on both the server and the browser.
 */
const restoreBinary = (payload, binaries) => {
    return walkRestore(payload, toBinaryMap(binaries));
};
exports.restoreBinary = restoreBinary;
/**
 * Normalize any supported binary value into a Blob so it can be appended to a
 * (browser or Node 18+) FormData instance.
 */
const toBlob = (data) => {
    if (typeof Blob !== 'undefined' && data instanceof Blob) {
        return data;
    }
    if (data instanceof ArrayBuffer) {
        return new Blob([data]);
    }
    if (ArrayBuffer.isView(data)) {
        return new Blob([data]);
    }
    return new Blob([data]);
};
exports.toBlob = toBlob;
//# sourceMappingURL=binaryCodec.js.map