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
const walkExtract = (value, binaries) => {
    if ((0, exports.isBinaryData)(value)) {
        const id = `${exports.BINARY_PLACEHOLDER_PREFIX}${(0, random_id_1.getUniqueID)()}`;
        binaries.push({ id, data: value });
        return id;
    }
    if (Array.isArray(value)) {
        return value.map(v => walkExtract(v, binaries));
    }
    if (isPlainObject(value)) {
        const out = {};
        for (const key of Object.keys(value)) {
            out[key] = walkExtract(value[key], binaries);
        }
        return out;
    }
    return value;
};
/**
 * Deep-clone `input`, replacing every binary value with a string placeholder id
 * and collecting the original binary data into `binaries`.
 */
const extractBinary = (input) => {
    const binaries = [];
    const payload = walkExtract(input, binaries);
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
        const out = {};
        for (const key of Object.keys(value)) {
            out[key] = walkRestore(value[key], binaries);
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