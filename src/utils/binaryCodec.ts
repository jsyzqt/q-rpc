import { getUniqueID } from './random-id';

export const BINARY_PLACEHOLDER_PREFIX = '__qrpc_binary_data_id_';

export interface QrpcBinaryMeta {
    /** Original JS binary type, e.g. 'Uint8Array', 'Float32Array', 'Buffer', 'Blob', 'File'. */
    type: string;
    /** Byte length. */
    length: number;
    /** Element count for typed arrays. */
    elementCount?: number;
    /** Endianness of the source typed-array data. */
    littleEndian?: boolean;
    /** File name for File values. */
    name?: string;
    /** MIME type for Blob/File values. */
    mime?: string;
}

export interface QrpcBinaryItem {
    id: string;
    data: any;
    meta?: QrpcBinaryMeta;
}

const HOST_LITTLE_ENDIAN = (() => {
    const buffer = new ArrayBuffer(2);
    new DataView(buffer).setUint16(0, 1, true);
    return new Uint8Array(buffer)[0] === 1;
})();

const typedArrayCtors: Record<string, any> = {};
const registerTypedArray = (name: string, ctor: any) => {
    if (typeof ctor !== 'undefined') {
        typedArrayCtors[name] = ctor;
    }
};
registerTypedArray('Int8Array', typeof Int8Array !== 'undefined' ? Int8Array : undefined);
registerTypedArray('Uint8Array', typeof Uint8Array !== 'undefined' ? Uint8Array : undefined);
registerTypedArray('Uint8ClampedArray', typeof Uint8ClampedArray !== 'undefined' ? Uint8ClampedArray : undefined);
registerTypedArray('Int16Array', typeof Int16Array !== 'undefined' ? Int16Array : undefined);
registerTypedArray('Uint16Array', typeof Uint16Array !== 'undefined' ? Uint16Array : undefined);
registerTypedArray('Int32Array', typeof Int32Array !== 'undefined' ? Int32Array : undefined);
registerTypedArray('Uint32Array', typeof Uint32Array !== 'undefined' ? Uint32Array : undefined);
registerTypedArray('Float32Array', typeof Float32Array !== 'undefined' ? Float32Array : undefined);
registerTypedArray('Float64Array', typeof Float64Array !== 'undefined' ? Float64Array : undefined);
registerTypedArray('BigInt64Array', typeof BigInt64Array !== 'undefined' ? BigInt64Array : undefined);
registerTypedArray('BigUint64Array', typeof BigUint64Array !== 'undefined' ? BigUint64Array : undefined);

const tagName = (value: any): string => {
    const tag = Object.prototype.toString.call(value);
    const match = /^\[object (.+)\]$/.exec(tag);
    return match ? match[1] : (value?.constructor?.name ?? 'Uint8Array');
};

const describeBinary = (value: any): QrpcBinaryMeta => {
    if (typeof Buffer !== 'undefined' && Buffer.isBuffer(value)) {
        return { type: 'Buffer', length: value.byteLength };
    }
    if (value instanceof ArrayBuffer) {
        return { type: 'ArrayBuffer', length: value.byteLength };
    }
    if (value instanceof DataView) {
        return { type: 'DataView', length: value.byteLength };
    }
    if (ArrayBuffer.isView(value)) {
        const view = value as any;
        const type = tagName(value);
        const bytesPerElement = view.BYTES_PER_ELEMENT || 1;
        const elementCount = typeof view.length === 'number'
            ? view.length
            : Math.floor(value.byteLength / bytesPerElement);
        return {
            type,
            length: value.byteLength,
            elementCount,
            littleEndian: HOST_LITTLE_ENDIAN,
        };
    }
    if (typeof Blob !== 'undefined' && value instanceof Blob) {
        const isFile = typeof File !== 'undefined' && value instanceof File;
        return {
            type: isFile ? 'File' : 'Blob',
            length: value.size,
            name: isFile ? (value as any).name : undefined,
            mime: value.type || undefined,
        };
    }
    return { type: 'Uint8Array', length: 0 };
};

/**
 * Detect a value that carries raw binary data. Works both in browsers and Node:
 * ArrayBuffer, any typed array / DataView / Node Buffer, Blob / File.
 */
export const isBinaryData = (value: any): boolean => {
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

export const isBinaryPlaceholder = (value: any): value is string => {
    return typeof value === 'string' && value.startsWith(BINARY_PLACEHOLDER_PREFIX);
};

const isPlainObject = (value: any): boolean => {
    if (value === null || typeof value !== 'object') {
        return false;
    }
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
};

// Assign an own property without triggering the `__proto__` accessor, which
// prevents prototype pollution from client-controlled keys.
const assignOwn = (target: Record<string, any>, key: string, value: any): void => {
    Object.defineProperty(target, key, {
        value,
        enumerable: true,
        configurable: true,
        writable: true,
    });
};

// Objects we leave untouched: JSON already knows how to represent them, or their
// internals are not enumerable. Map/Set are encoded explicitly below.
const isPassthroughObject = (value: any): boolean => {
    return value instanceof Date
        || value instanceof RegExp
        || value instanceof Error
        || typeof value.toJSON === 'function';
};

const MAP_TAG = '__qrpc_encoded_map__';
const SET_TAG = '__qrpc_encoded_set__';

const walkExtract = (value: any, binaries: QrpcBinaryItem[], seen: WeakSet<object>): any => {
    if (isBinaryData(value)) {
        const id = `${BINARY_PLACEHOLDER_PREFIX}${getUniqueID()}`;
        binaries.push({ id, data: value, meta: describeBinary(value) });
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
        const out: Record<string, any> = {};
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
const requiresTransform = (value: any, seen: WeakSet<object>): boolean => {
    if (isBinaryData(value)) {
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
export const extractBinary = (input: any): { payload: any; binaries: QrpcBinaryItem[] } => {
    if (!requiresTransform(input, new WeakSet<object>())) {
        return { payload: input, binaries: [] };
    }
    const binaries: QrpcBinaryItem[] = [];
    const payload = walkExtract(input, binaries, new WeakSet<object>());
    return { payload, binaries };
};

const swapBytes = (bytes: Uint8Array, elementSize: number): Uint8Array => {
    if (elementSize <= 1) {
        return bytes;
    }
    const out = new Uint8Array(bytes);
    for (let i = 0; i + elementSize <= out.length; i += elementSize) {
        for (let a = 0, b = elementSize - 1; a < b; a++, b--) {
            const tmp = out[i + a];
            out[i + a] = out[i + b];
            out[i + b] = tmp;
        }
    }
    return out;
};

const asBytes = (data: any): Uint8Array | undefined => {
    if (data instanceof Uint8Array) {
        return data;
    }
    if (data instanceof ArrayBuffer) {
        return new Uint8Array(data);
    }
    if (ArrayBuffer.isView(data)) {
        return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    }
    return undefined;
};

const materializeBinary = (data: any, meta?: QrpcBinaryMeta): any => {
    if (!meta) {
        return data;
    }
    const bytes = asBytes(data);
    if (!bytes) {
        // e.g. a Blob that the caller has not read into bytes yet
        return data;
    }

    switch (meta.type) {
        case 'ArrayBuffer':
            return new Uint8Array(bytes).buffer;
        case 'DataView': {
            const copy = new Uint8Array(bytes);
            return new DataView(copy.buffer);
        }
        case 'Buffer':
            return typeof Buffer !== 'undefined' ? Buffer.from(bytes) : bytes;
        case 'Blob':
        case 'File': {
            if (typeof Blob === 'undefined') {
                return bytes;
            }
            const blob = new Blob([bytes as any], meta.mime ? { type: meta.mime } : undefined);
            if (meta.type === 'File' && typeof File !== 'undefined') {
                try {
                    return new File([bytes as any], meta.name ?? 'blob', meta.mime ? { type: meta.mime } : undefined);
                } catch (e) {
                    return blob;
                }
            }
            return blob;
        }
        default: {
            const Ctor = typedArrayCtors[meta.type];
            if (!Ctor) {
                return bytes;
            }
            const bytesPerElement = Ctor.BYTES_PER_ELEMENT || 1;
            const elementCount = meta.elementCount ?? Math.floor(bytes.byteLength / bytesPerElement);
            let source = bytes;
            if (bytesPerElement > 1
                && meta.littleEndian !== undefined
                && meta.littleEndian !== HOST_LITTLE_ENDIAN) {
                source = swapBytes(bytes, bytesPerElement);
            }
            const copy = new Uint8Array(source);
            return new Ctor(copy.buffer, 0, elementCount);
        }
    }
};

const toBinaryMap = (
    binaries: QrpcBinaryItem[] | Map<string, QrpcBinaryItem>,
): Map<string, QrpcBinaryItem> => {
    if (binaries instanceof Map) {
        return binaries;
    }
    const map = new Map<string, QrpcBinaryItem>();
    for (const item of binaries) {
        if (item && item.id !== undefined) {
            map.set(item.id, item);
        }
    }
    return map;
};

const walkRestore = (value: any, binaries: Map<string, QrpcBinaryItem>): any => {
    if (isBinaryPlaceholder(value)) {
        const item = binaries.get(value);
        return item ? materializeBinary(item.data, item.meta) : value;
    }
    if (Array.isArray(value)) {
        return value.map(v => walkRestore(v, binaries));
    }
    if (isPlainObject(value)) {
        const keys = Object.keys(value);
        if (keys.length === 1 && keys[0] === MAP_TAG) {
            const entries = value[MAP_TAG] as any[];
            return new Map(entries.map(([key, item]) => [
                walkRestore(key, binaries),
                walkRestore(item, binaries),
            ]));
        }
        if (keys.length === 1 && keys[0] === SET_TAG) {
            const values = value[SET_TAG] as any[];
            return new Set(values.map(item => walkRestore(item, binaries)));
        }
        const out: Record<string, any> = {};
        for (const key of keys) {
            assignOwn(out, key, walkRestore(value[key], binaries));
        }
        return out;
    }
    return value;
};

/**
 * Deep-clone `payload`, replacing placeholder ids back with the binary values
 * supplied in `binaries`. When metadata is available the original binary type
 * (typed array, ArrayBuffer, Buffer, Blob/File) is restored.
 */
export const restoreBinary = (payload: any, binaries: QrpcBinaryItem[] | Map<string, QrpcBinaryItem>): any => {
    return walkRestore(payload, toBinaryMap(binaries));
};

/**
 * Normalize any supported binary value into a Blob so it can be appended to a
 * (browser or Node 18+) FormData instance.
 */
export const toBlob = (data: any): any => {
    if (typeof Blob !== 'undefined' && data instanceof Blob) {
        return data;
    }
    if (data instanceof ArrayBuffer) {
        return new Blob([data]);
    }
    if (ArrayBuffer.isView(data)) {
        return new Blob([data as any]);
    }
    return new Blob([data as any]);
};
