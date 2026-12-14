import { QrpcBinaryMeta } from './binaryCodec';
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
export type WsFrameBinaryMeta = {
    id: string;
} & QrpcBinaryMeta;
export declare const toUint8Array: (data: any) => Promise<Uint8Array>;
export declare const encodeFrame: (payload: any) => Promise<Uint8Array>;
export declare const decodeFrame: (data: any, binaryType?: WsBinaryType) => any;
//# sourceMappingURL=wsFrame.d.ts.map