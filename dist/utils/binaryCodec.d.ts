export declare const BINARY_PLACEHOLDER_PREFIX = "__qrpc_binary_data_id_";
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
/**
 * Detect a value that carries raw binary data. Works both in browsers and Node:
 * ArrayBuffer, any typed array / DataView / Node Buffer, Blob / File.
 */
export declare const isBinaryData: (value: any) => boolean;
export declare const isBinaryPlaceholder: (value: any) => value is string;
/**
 * Deep-clone `input`, replacing every binary value with a string placeholder id
 * and collecting the original binary data into `binaries`. Works for arrays,
 * plain objects and class instances (enumerable properties); circular structures
 * are rejected with a clear error.
 *
 * When there is nothing to transform the original object is returned as-is, so
 * JSON-only payloads avoid a full deep clone.
 */
export declare const extractBinary: (input: any) => {
    payload: any;
    binaries: QrpcBinaryItem[];
};
/**
 * Deep-clone `payload`, replacing placeholder ids back with the binary values
 * supplied in `binaries`. When metadata is available the original binary type
 * (typed array, ArrayBuffer, Buffer, Blob/File) is restored.
 */
export declare const restoreBinary: (payload: any, binaries: QrpcBinaryItem[] | Map<string, QrpcBinaryItem>) => any;
/**
 * Normalize any supported binary value into a Blob so it can be appended to a
 * (browser or Node 18+) FormData instance.
 */
export declare const toBlob: (data: any) => any;
//# sourceMappingURL=binaryCodec.d.ts.map