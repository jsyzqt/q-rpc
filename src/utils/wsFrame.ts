import { extractBinary, restoreBinary, QrpcBinaryItem } from './binaryCodec';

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

export interface WsFrameBinaryMeta {
    id: string;
    length: number;
}

interface WsFrameHeader {
    payload: any;
    binaries: WsFrameBinaryMeta[];
}

const HEADER_LENGTH_BYTES = 4;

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
        metas.push({ id: item.id, length: bytes.byteLength });
        parts.push(bytes);
    }

    const header: WsFrameHeader = { payload: cleanPayload, binaries: metas };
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
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    const headerLength = view.getUint32(0, false);
    const headerStart = HEADER_LENGTH_BYTES;
    const headerEnd = headerStart + headerLength;
    const header = JSON.parse(new TextDecoder().decode(bytes.subarray(headerStart, headerEnd))) as WsFrameHeader;

    let offset = headerEnd;
    const binaries: QrpcBinaryItem[] = [];
    for (const meta of header.binaries) {
        const slice = bytes.slice(offset, offset + meta.length);
        offset += meta.length;

        let value: any = slice;
        if (binaryType === 'arraybuffer') {
            value = slice.buffer;
        } else if (binaryType === 'blob' && typeof Blob !== 'undefined') {
            value = new Blob([slice]);
        }
        binaries.push({ id: meta.id, data: value });
    }

    return restoreBinary(header.payload, binaries);
};
