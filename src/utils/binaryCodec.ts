import { getUniqueID } from './random-id';

export const BINARY_PLACEHOLDER_PREFIX = '__qrpc_binary_data_id_';

export interface QrpcBinaryItem {
    id: string;
    data: any;
}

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

const walkExtract = (value: any, binaries: QrpcBinaryItem[]): any => {
    if (isBinaryData(value)) {
        const id = `${BINARY_PLACEHOLDER_PREFIX}${getUniqueID()}`;
        binaries.push({ id, data: value });
        return id;
    }
    if (Array.isArray(value)) {
        return value.map(v => walkExtract(v, binaries));
    }
    if (isPlainObject(value)) {
        const out: Record<string, any> = {};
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
export const extractBinary = (input: any): { payload: any; binaries: QrpcBinaryItem[] } => {
    const binaries: QrpcBinaryItem[] = [];
    const payload = walkExtract(input, binaries);
    return { payload, binaries };
};

const toBinaryMap = (binaries: QrpcBinaryItem[] | Map<string, any>): Map<string, any> => {
    if (binaries instanceof Map) {
        return binaries;
    }
    const map = new Map<string, any>();
    for (const item of binaries) {
        if (item && item.id !== undefined) {
            map.set(item.id, item.data);
        }
    }
    return map;
};

const walkRestore = (value: any, binaries: Map<string, any>): any => {
    if (isBinaryPlaceholder(value)) {
        return binaries.has(value) ? binaries.get(value) : value;
    }
    if (Array.isArray(value)) {
        return value.map(v => walkRestore(v, binaries));
    }
    if (isPlainObject(value)) {
        const out: Record<string, any> = {};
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
export const restoreBinary = (payload: any, binaries: QrpcBinaryItem[] | Map<string, any>): any => {
    return walkRestore(payload, toBinaryMap(binaries));
};

/**
 * Normalize any supported binary value into a Blob so it can be appended to a
 * (browser or Node 18+) FormData instance.
 */
export const toBlob = (data: any): Blob => {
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
