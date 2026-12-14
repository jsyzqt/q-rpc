import { extractBinary, restoreBinary, QrpcBinaryItem, QrpcBinaryMeta } from './binaryCodec';

/**
 * Scheme B framing for a single RPC message carried in one WebSocket binary frame:
 *
 *   [4 bytes header length, big-endian uint32][header JSON (utf8)][binary bytes...]
 *
 * The header holds the JSON payload (with `__qrpc_binary_data_id_*` placeholders)
 * plus an ordered list of `{ id, length }` describing the concatenated binary
 * bytes that follow. This lets binary data travel in both directions without the
 * ~33% overhead of base64.
 */

export type WsBinaryType = 'uint8array' | 'arraybuffer' | 'blob';

export type WsFrameBinaryMeta = { id: string } & QrpcBinaryMeta;

interface WsFrameHeader {
    v?: number;
    payload: any;
    binaries: WsFrameBinaryMeta[];
}

const HEADER_LENGTH_BYTES = 4;
const FRAME_VERSION = 1;

export const toUint8Array = async (data: any): Promise<Uint8Array> => {
    if (data instanceof Uint8Array) {
        return data;
    }
    if (data instanceof ArrayBuffer) {
        return new Uint8Array(data);
    }
    if (ArrayBuffer.isView(data)) {
        return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    }
    if (typeof Blob !== 'undefined' && data instanceof Blob) {
        return new Uint8Array(await data.arrayBuffer());
    }
    return new Uint8Array(data);
};

export const encodeFrame = async (payload: any): Promise<Uint8Array> => {
    const { payload: cleanPayload, binaries } = extractBinary(payload);

    const metas: WsFrameBinaryMeta[] = [];
    const parts: Uint8Array[] = [];
    for (const item of binaries) {
        const bytes = await toUint8Array(item.data);
        metas.push({
            ...(item.meta ?? { type: 'Uint8Array', length: bytes.byteLength }),
            id: item.id,
            length: bytes.byteLength,
        });
        parts.push(bytes);
    }

    const header: WsFrameHeader = { v: FRAME_VERSION, payload: cleanPayload, binaries: metas };
    const headerBytes = new TextEncoder().encode(JSON.stringify(header));
    const bodyLength = parts.reduce((sum, part) => sum + part.byteLength, 0);

    const frame = new Uint8Array(HEADER_LENGTH_BYTES + headerBytes.byteLength + bodyLength);
    new DataView(frame.buffer).setUint32(0, headerBytes.byteLength, false);
    frame.set(headerBytes, HEADER_LENGTH_BYTES);

    let offset = HEADER_LENGTH_BYTES + headerBytes.byteLength;
    for (const part of parts) {
        frame.set(part, offset);
        offset += part.byteLength;
    }

    return frame;
};

export const decodeFrame = (data: any, binaryType: WsBinaryType = 'uint8array'): any => {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);

    if (bytes.byteLength < HEADER_LENGTH_BYTES) {
        throw new Error('Invalid frame: missing header length.');
    }

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const headerLength = view.getUint32(0, false);
    const headerStart = HEADER_LENGTH_BYTES;
    const headerEnd = headerStart + headerLength;

    if (headerLength === 0 || headerEnd > bytes.byteLength) {
        throw new Error('Invalid frame: bad header length.');
    }

    const header = JSON.parse(new TextDecoder().decode(bytes.subarray(headerStart, headerEnd))) as WsFrameHeader;

    if (header.v !== undefined && header.v !== FRAME_VERSION) {
        throw new Error(`Unsupported frame version: ${header.v}.`);
    }
    if (!Array.isArray(header.binaries)) {
        throw new Error('Invalid frame: missing binary metadata.');
    }

    let offset = headerEnd;
    const binaries: QrpcBinaryItem[] = [];
    for (const meta of header.binaries) {
        if (!meta || typeof meta.id !== 'string' || !Number.isInteger(meta.length) || meta.length < 0) {
            throw new Error('Invalid frame: bad binary metadata.');
        }
        if (offset + meta.length > bytes.byteLength) {
            throw new Error('Invalid frame: truncated binary payload.');
        }

        const slice = bytes.slice(offset, offset + meta.length);
        offset += meta.length;

        const binaryMeta: QrpcBinaryMeta | undefined = meta.type
            ? {
                type: meta.type,
                length: meta.length,
                elementCount: meta.elementCount,
                littleEndian: meta.littleEndian,
                name: meta.name,
                mime: meta.mime,
            }
            : undefined;

        if (binaryMeta) {
            // Metadata-driven restoration ignores `binaryType` so typed arrays
            // (Float32Array, Uint16Array, ...) round-trip correctly.
            binaries.push({ id: meta.id, data: slice, meta: binaryMeta });
        } else {
            let value: any = slice;
            if (binaryType === 'arraybuffer') {
                value = slice.buffer;
            } else if (binaryType === 'blob' && typeof Blob !== 'undefined') {
                value = new Blob([slice]);
            }
            binaries.push({ id: meta.id, data: value });
        }
    }

    if (offset !== bytes.byteLength) {
        throw new Error('Invalid frame: unexpected trailing bytes.');
    }

    return restoreBinary(header.payload, binaries);
};
