"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.taskDigestsEqual = exports.computeTaskDigest = exports.canonicalizeTaskArgs = exports.TASK_DIGEST_VERSION = void 0;
const errors_1 = require("../errors");
const binaryCodec_1 = require("./binaryCodec");
exports.TASK_DIGEST_VERSION = 1;
const toHex = (bytes) => {
    let out = '';
    for (let i = 0; i < bytes.length; i++) {
        out += bytes[i].toString(16).padStart(2, '0');
    }
    return out;
};
const utf8Bytes = (value) => {
    if (typeof TextEncoder !== 'undefined') {
        return new TextEncoder().encode(value);
    }
    if (typeof Buffer !== 'undefined') {
        return new Uint8Array(Buffer.from(value, 'utf8'));
    }
    const encoded = unescape(encodeURIComponent(value));
    const bytes = new Uint8Array(encoded.length);
    for (let i = 0; i < encoded.length; i++) {
        bytes[i] = encoded.charCodeAt(i);
    }
    return bytes;
};
// Compact deterministic SHA-256 (works in Node and browsers without crypto imports).
const SHA256_K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
const rotr = (value, bits) => (value >>> bits) | (value << (32 - bits));
const sha256Hex = (input) => {
    const bytes = utf8Bytes(input);
    const bitLength = bytes.length * 8;
    const paddedLength = (((bytes.length + 9 + 63) >> 6) << 6);
    const data = new Uint8Array(paddedLength);
    data.set(bytes);
    data[bytes.length] = 0x80;
    const view = new DataView(data.buffer);
    const highBits = Math.floor(bitLength / 0x100000000);
    const lowBits = bitLength >>> 0;
    view.setUint32(paddedLength - 8, highBits, false);
    view.setUint32(paddedLength - 4, lowBits, false);
    const h = new Uint32Array([
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
        0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
    ]);
    const w = new Uint32Array(64);
    for (let offset = 0; offset < paddedLength; offset += 64) {
        for (let i = 0; i < 16; i++) {
            w[i] = view.getUint32(offset + i * 4, false);
        }
        for (let i = 16; i < 64; i++) {
            const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
            const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
            w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
        }
        let a = h[0], b = h[1], c = h[2], d = h[3];
        let e = h[4], f = h[5], g = h[6], hh = h[7];
        for (let i = 0; i < 64; i++) {
            const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
            const ch = (e & f) ^ (~e & g);
            const temp1 = (hh + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
            const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
            const maj = (a & b) ^ (a & c) ^ (b & c);
            const temp2 = (S0 + maj) >>> 0;
            hh = g;
            g = f;
            f = e;
            e = (d + temp1) >>> 0;
            d = c;
            c = b;
            b = a;
            a = (temp1 + temp2) >>> 0;
        }
        h[0] = (h[0] + a) >>> 0;
        h[1] = (h[1] + b) >>> 0;
        h[2] = (h[2] + c) >>> 0;
        h[3] = (h[3] + d) >>> 0;
        h[4] = (h[4] + e) >>> 0;
        h[5] = (h[5] + f) >>> 0;
        h[6] = (h[6] + g) >>> 0;
        h[7] = (h[7] + hh) >>> 0;
    }
    return [...h].map(v => v.toString(16).padStart(8, '0')).join('');
};
const binaryBytes = (value) => {
    var _a;
    var _b;
    if (typeof Buffer !== 'undefined' && Buffer.isBuffer(value)) {
        return { type: 'Buffer', bytes: new Uint8Array(value.buffer, value.byteOffset, value.byteLength) };
    }
    if (value instanceof ArrayBuffer) {
        return { type: 'ArrayBuffer', bytes: new Uint8Array(value) };
    }
    if (ArrayBuffer.isView(value)) {
        if (value instanceof DataView) {
            return { type: 'DataView', bytes: new Uint8Array(value.buffer, value.byteOffset, value.byteLength) };
        }
        const ctorName = (_b = (_a = value === null || value === void 0 ? void 0 : value.constructor) === null || _a === void 0 ? void 0 : _a.name) !== null && _b !== void 0 ? _b : 'Uint8Array';
        return { type: ctorName, bytes: new Uint8Array(value.buffer, value.byteOffset, value.byteLength) };
    }
    return undefined;
};
const quote = (value) => JSON.stringify(value);
const encodeValue = async (value, ancestors) => {
    var _a;
    if (value === null || value === undefined) {
        return value === null ? '["null"]' : '["undefined"]';
    }
    const type = typeof value;
    if (type === 'boolean') {
        return `["boolean",${value ? 'true' : 'false'}]`;
    }
    if (type === 'number') {
        if (Number.isNaN(value)) {
            return '["number","NaN"]';
        }
        if (value === Infinity) {
            return '["number","Infinity"]';
        }
        if (value === -Infinity) {
            return '["number","-Infinity"]';
        }
        if (Object.is(value, -0)) {
            return '["number","-0"]';
        }
        return `["number",${quote(String(value))}]`;
    }
    if (type === 'bigint') {
        return `["bigint",${quote(value.toString())}]`;
    }
    if (type === 'string') {
        if (value.startsWith(binaryCodec_1.BINARY_PLACEHOLDER_PREFIX)) {
            return '["binary-placeholder"]';
        }
        return `["string",${quote(value)}]`;
    }
    if (type !== 'object') {
        throw new errors_1.QrpcError({
            code: errors_1.QrpcErrorCode.INVALID_REQUEST,
            message: `Unsupported task argument type '${type}'.`,
            origin: 'remote',
        });
    }
    if (ancestors.has(value)) {
        throw new errors_1.QrpcError({
            code: errors_1.QrpcErrorCode.INVALID_REQUEST,
            message: 'Circular task argument.',
            origin: 'remote',
        });
    }
    ancestors.add(value);
    try {
        if (value instanceof Date) {
            return `["date",${quote(String(value.getTime()))}]`;
        }
        if (value instanceof RegExp) {
            return `["regexp",${quote(value.source)},${quote(value.flags)}]`;
        }
        if (typeof Blob !== 'undefined' && value instanceof Blob) {
            const isFile = typeof File !== 'undefined' && value instanceof File;
            const buffer = await value.arrayBuffer();
            const bytes = new Uint8Array(buffer);
            const name = isFile ? value.name : '';
            return `["binary",${quote(isFile ? 'File' : 'Blob')},${bytes.length},${quote((_a = value.type) !== null && _a !== void 0 ? _a : '')},${quote(name)},${quote(toHex(bytes))}]`;
        }
        const binary = binaryBytes(value);
        if (binary) {
            return `["binary",${quote(binary.type)},${binary.bytes.length},${quote(toHex(binary.bytes))}]`;
        }
        if (Array.isArray(value)) {
            const items = [];
            for (const item of value) {
                items.push(await encodeValue(item, ancestors));
            }
            return `["array",[${items.join(',')}]]`;
        }
        if (value instanceof Map) {
            const entries = [];
            for (const [key, item] of value.entries()) {
                entries.push(`[${await encodeValue(key, ancestors)},${await encodeValue(item, ancestors)}]`);
            }
            // Map insertion order is not semantically significant for idempotency.
            entries.sort();
            return `["map",[${entries.join(',')}]]`;
        }
        if (value instanceof Set) {
            const items = [];
            for (const item of value.values()) {
                items.push(await encodeValue(item, ancestors));
            }
            items.sort();
            return `["set",[${items.join(',')}]]`;
        }
        const keys = Object.keys(value).sort();
        const entries = [];
        for (const key of keys) {
            entries.push(`${quote(key)}:${await encodeValue(value[key], ancestors)}`);
        }
        return `["object",{${entries.join(',')}}]`;
    }
    finally {
        ancestors.delete(value);
    }
};
/** Versioned canonical JSON-like encoding used for idempotency digests. */
const canonicalizeTaskArgs = async (value) => {
    return encodeValue(value, new Set());
};
exports.canonicalizeTaskArgs = canonicalizeTaskArgs;
/** Compute the versioned SHA-256 digest of validated task arguments. */
const computeTaskDigest = async (value) => {
    const canonical = await (0, exports.canonicalizeTaskArgs)(value);
    return {
        version: exports.TASK_DIGEST_VERSION,
        value: sha256Hex(`qrpc-task-digest-v${exports.TASK_DIGEST_VERSION}\0${canonical}`),
    };
};
exports.computeTaskDigest = computeTaskDigest;
const taskDigestsEqual = (a, b) => {
    return !!a && !!b && a.version === b.version && a.value === b.value;
};
exports.taskDigestsEqual = taskDigestsEqual;
//# sourceMappingURL=taskDigest.js.map