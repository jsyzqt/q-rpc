var __defProp = Object.defineProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// src/errors.ts
var QrpcErrorCode = {
  INVALID_REQUEST: 1e3,
  UNSUPPORTED_VERSION: 1001,
  METHOD_NOT_FOUND: 1002,
  SERVICE_NOT_FOUND: 1003,
  DUPLICATE_REQUEST_ID: 1004,
  CANCELLED: 1005,
  TASK_NOT_FOUND: 1006,
  TASK_EXPIRED: 1007,
  TASK_NOT_CANCELLABLE: 1008,
  TASK_IN_PROGRESS: 1009,
  IDEMPOTENCY_CONFLICT: 1010,
  TASK_STATE_UNKNOWN: 1011,
  UNAUTHORIZED: 2e3,
  FORBIDDEN: 2001,
  TIMEOUT: 3e3,
  CONNECTION_CLOSED: 3001,
  CONNECTION_FAILED: 3002,
  OVERLOADED: 3003,
  HTTP_ERROR: 3004,
  SERIALIZATION_ERROR: 4e3,
  INVALID_FRAME: 4001,
  INVALID_RESPONSE: 4002,
  INTERNAL_ERROR: 5e3
};
var QrpcError = class extends Error {
  constructor(info, requestId) {
    super(info.message);
    this.name = "QrpcError";
    this.code = info.code;
    this.origin = info.origin ?? "local";
    this.requestId = requestId;
    this.data = info.data;
  }
  toInfo() {
    return {
      code: this.code,
      message: this.message,
      origin: this.origin,
      data: this.data
    };
  }
};
var httpStatusForError = (code) => {
  switch (code) {
    case QrpcErrorCode.INVALID_REQUEST:
    case QrpcErrorCode.UNSUPPORTED_VERSION:
      return 400;
    case QrpcErrorCode.CANCELLED:
      return 409;
    case QrpcErrorCode.TASK_NOT_FOUND:
      return 404;
    case QrpcErrorCode.TASK_EXPIRED:
      return 410;
    case QrpcErrorCode.TASK_NOT_CANCELLABLE:
    case QrpcErrorCode.TASK_IN_PROGRESS:
    case QrpcErrorCode.IDEMPOTENCY_CONFLICT:
    case QrpcErrorCode.TASK_STATE_UNKNOWN:
      return 409;
    case QrpcErrorCode.METHOD_NOT_FOUND:
    case QrpcErrorCode.SERVICE_NOT_FOUND:
      return 404;
    case QrpcErrorCode.DUPLICATE_REQUEST_ID:
      return 409;
    case QrpcErrorCode.UNAUTHORIZED:
      return 401;
    case QrpcErrorCode.FORBIDDEN:
      return 403;
    case QrpcErrorCode.TIMEOUT:
      return 504;
    case QrpcErrorCode.CONNECTION_CLOSED:
    case QrpcErrorCode.CONNECTION_FAILED:
    case QrpcErrorCode.OVERLOADED:
      return 503;
    case QrpcErrorCode.HTTP_ERROR:
      return 502;
    default:
      if (code >= 4e3 && code < 5e3) {
        return 400;
      }
      return 500;
  }
};

// src/utils/binaryCodec.ts
var binaryCodec_exports = {};
__export(binaryCodec_exports, {
  BINARY_PLACEHOLDER_PREFIX: () => BINARY_PLACEHOLDER_PREFIX,
  extractBinary: () => extractBinary,
  isBinaryData: () => isBinaryData,
  isBinaryPlaceholder: () => isBinaryPlaceholder,
  restoreBinary: () => restoreBinary,
  toBlob: () => toBlob
});

// src/utils/random-id.ts
var counter = 0;
var instanceId = Math.random().toString(36).slice(2, 10) || "inst";
var MAX_COUNTER = 2147483647;
var getUniqueID = () => {
  counter = counter >= MAX_COUNTER ? 1 : counter + 1;
  return `${Date.now().toString(36)}-${counter.toString(36)}-${instanceId}`;
};

// src/utils/binaryCodec.ts
var BINARY_PLACEHOLDER_PREFIX = "__qrpc_binary_data_id_";
var HOST_LITTLE_ENDIAN = (() => {
  const buffer = new ArrayBuffer(2);
  new DataView(buffer).setUint16(0, 1, true);
  return new Uint8Array(buffer)[0] === 1;
})();
var typedArrayCtors = {};
var registerTypedArray = (name, ctor) => {
  if (typeof ctor !== "undefined") {
    typedArrayCtors[name] = ctor;
  }
};
registerTypedArray("Int8Array", typeof Int8Array !== "undefined" ? Int8Array : void 0);
registerTypedArray("Uint8Array", typeof Uint8Array !== "undefined" ? Uint8Array : void 0);
registerTypedArray("Uint8ClampedArray", typeof Uint8ClampedArray !== "undefined" ? Uint8ClampedArray : void 0);
registerTypedArray("Int16Array", typeof Int16Array !== "undefined" ? Int16Array : void 0);
registerTypedArray("Uint16Array", typeof Uint16Array !== "undefined" ? Uint16Array : void 0);
registerTypedArray("Int32Array", typeof Int32Array !== "undefined" ? Int32Array : void 0);
registerTypedArray("Uint32Array", typeof Uint32Array !== "undefined" ? Uint32Array : void 0);
registerTypedArray("Float32Array", typeof Float32Array !== "undefined" ? Float32Array : void 0);
registerTypedArray("Float64Array", typeof Float64Array !== "undefined" ? Float64Array : void 0);
registerTypedArray("BigInt64Array", typeof BigInt64Array !== "undefined" ? BigInt64Array : void 0);
registerTypedArray("BigUint64Array", typeof BigUint64Array !== "undefined" ? BigUint64Array : void 0);
var tagName = (value) => {
  const tag = Object.prototype.toString.call(value);
  const match = /^\[object (.+)\]$/.exec(tag);
  return match ? match[1] : value?.constructor?.name ?? "Uint8Array";
};
var describeBinary = (value) => {
  if (typeof Buffer !== "undefined" && Buffer.isBuffer(value)) {
    return { type: "Buffer", length: value.byteLength };
  }
  if (value instanceof ArrayBuffer) {
    return { type: "ArrayBuffer", length: value.byteLength };
  }
  if (value instanceof DataView) {
    return { type: "DataView", length: value.byteLength };
  }
  if (ArrayBuffer.isView(value)) {
    const view = value;
    const type = tagName(value);
    const bytesPerElement = view.BYTES_PER_ELEMENT || 1;
    const elementCount = typeof view.length === "number" ? view.length : Math.floor(value.byteLength / bytesPerElement);
    return {
      type,
      length: value.byteLength,
      elementCount,
      littleEndian: HOST_LITTLE_ENDIAN
    };
  }
  if (typeof Blob !== "undefined" && value instanceof Blob) {
    const isFile = typeof File !== "undefined" && value instanceof File;
    return {
      type: isFile ? "File" : "Blob",
      length: value.size,
      name: isFile ? value.name : void 0,
      mime: value.type || void 0
    };
  }
  return { type: "Uint8Array", length: 0 };
};
var isBinaryData = (value) => {
  if (value === null || value === void 0) {
    return false;
  }
  if (value instanceof ArrayBuffer) {
    return true;
  }
  if (ArrayBuffer.isView(value)) {
    return true;
  }
  if (typeof Blob !== "undefined" && value instanceof Blob) {
    return true;
  }
  return false;
};
var isBinaryPlaceholder = (value) => {
  return typeof value === "string" && value.startsWith(BINARY_PLACEHOLDER_PREFIX);
};
var isPlainObject = (value) => {
  if (value === null || typeof value !== "object") {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};
var assignOwn = (target, key, value) => {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    configurable: true,
    writable: true
  });
};
var isPassthroughObject = (value) => {
  return value instanceof Date || value instanceof RegExp || value instanceof Error || typeof value.toJSON === "function";
};
var MAP_TAG = "__qrpc_encoded_map__";
var SET_TAG = "__qrpc_encoded_set__";
var walkExtract = (value, binaries, seen) => {
  if (isBinaryData(value)) {
    const id = `${BINARY_PLACEHOLDER_PREFIX}${getUniqueID()}`;
    binaries.push({ id, data: value, meta: describeBinary(value) });
    return id;
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) {
      throw new Error("Cannot serialize a circular structure.");
    }
    seen.add(value);
    const out = value.map((v) => walkExtract(v, binaries, seen));
    seen.delete(value);
    return out;
  }
  if (value instanceof Map) {
    if (seen.has(value)) {
      throw new Error("Cannot serialize a circular structure.");
    }
    seen.add(value);
    const entries = [...value.entries()].map(([key, item]) => [
      walkExtract(key, binaries, seen),
      walkExtract(item, binaries, seen)
    ]);
    seen.delete(value);
    return { [MAP_TAG]: entries };
  }
  if (value instanceof Set) {
    if (seen.has(value)) {
      throw new Error("Cannot serialize a circular structure.");
    }
    seen.add(value);
    const values = [...value.values()].map((item) => walkExtract(item, binaries, seen));
    seen.delete(value);
    return { [SET_TAG]: values };
  }
  if (value !== null && typeof value === "object" && !isPassthroughObject(value)) {
    if (seen.has(value)) {
      throw new Error("Cannot serialize a circular structure.");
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
var requiresTransform = (value, seen) => {
  if (isBinaryData(value)) {
    return true;
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) {
      throw new Error("Cannot serialize a circular structure.");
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
  if (value !== null && typeof value === "object" && !isPassthroughObject(value)) {
    if (seen.has(value)) {
      throw new Error("Cannot serialize a circular structure.");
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
var extractBinary = (input) => {
  if (!requiresTransform(input, /* @__PURE__ */ new WeakSet())) {
    return { payload: input, binaries: [] };
  }
  const binaries = [];
  const payload = walkExtract(input, binaries, /* @__PURE__ */ new WeakSet());
  return { payload, binaries };
};
var swapBytes = (bytes, elementSize) => {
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
var asBytes = (data) => {
  if (data instanceof Uint8Array) {
    return data;
  }
  if (data instanceof ArrayBuffer) {
    return new Uint8Array(data);
  }
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  return void 0;
};
var materializeBinary = (data, meta) => {
  if (!meta) {
    return data;
  }
  const bytes = asBytes(data);
  if (!bytes) {
    return data;
  }
  switch (meta.type) {
    case "ArrayBuffer":
      return new Uint8Array(bytes).buffer;
    case "DataView": {
      const copy = new Uint8Array(bytes);
      return new DataView(copy.buffer);
    }
    case "Buffer":
      return typeof Buffer !== "undefined" ? Buffer.from(bytes) : bytes;
    case "Blob":
    case "File": {
      if (typeof Blob === "undefined") {
        return bytes;
      }
      const blob = new Blob([bytes], meta.mime ? { type: meta.mime } : void 0);
      if (meta.type === "File" && typeof File !== "undefined") {
        try {
          return new File([bytes], meta.name ?? "blob", meta.mime ? { type: meta.mime } : void 0);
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
      if (bytesPerElement > 1 && meta.littleEndian !== void 0 && meta.littleEndian !== HOST_LITTLE_ENDIAN) {
        source = swapBytes(bytes, bytesPerElement);
      }
      const copy = new Uint8Array(source);
      return new Ctor(copy.buffer, 0, elementCount);
    }
  }
};
var toBinaryMap = (binaries) => {
  if (binaries instanceof Map) {
    return binaries;
  }
  const map = /* @__PURE__ */ new Map();
  for (const item of binaries) {
    if (item && item.id !== void 0) {
      map.set(item.id, item);
    }
  }
  return map;
};
var walkRestore = (value, binaries) => {
  if (isBinaryPlaceholder(value)) {
    const item = binaries.get(value);
    return item ? materializeBinary(item.data, item.meta) : value;
  }
  if (Array.isArray(value)) {
    return value.map((v) => walkRestore(v, binaries));
  }
  if (isPlainObject(value)) {
    const keys = Object.keys(value);
    if (keys.length === 1 && keys[0] === MAP_TAG) {
      const entries = value[MAP_TAG];
      return new Map(entries.map(([key, item]) => [
        walkRestore(key, binaries),
        walkRestore(item, binaries)
      ]));
    }
    if (keys.length === 1 && keys[0] === SET_TAG) {
      const values = value[SET_TAG];
      return new Set(values.map((item) => walkRestore(item, binaries)));
    }
    const out = {};
    for (const key of keys) {
      assignOwn(out, key, walkRestore(value[key], binaries));
    }
    return out;
  }
  return value;
};
var restoreBinary = (payload, binaries) => {
  return walkRestore(payload, toBinaryMap(binaries));
};
var toBlob = (data) => {
  if (typeof Blob !== "undefined" && data instanceof Blob) {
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

// src/utils/wsFrame.ts
var wsFrame_exports = {};
__export(wsFrame_exports, {
  decodeFrame: () => decodeFrame,
  encodeFrame: () => encodeFrame,
  toUint8Array: () => toUint8Array
});
var HEADER_LENGTH_BYTES = 4;
var FRAME_VERSION = 1;
var toUint8Array = async (data) => {
  if (data instanceof Uint8Array) {
    return data;
  }
  if (data instanceof ArrayBuffer) {
    return new Uint8Array(data);
  }
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  if (typeof Blob !== "undefined" && data instanceof Blob) {
    return new Uint8Array(await data.arrayBuffer());
  }
  return new Uint8Array(data);
};
var encodeFrame = async (payload) => {
  const { payload: cleanPayload, binaries } = extractBinary(payload);
  const metas = [];
  const parts = [];
  for (const item of binaries) {
    const bytes = await toUint8Array(item.data);
    metas.push({
      ...item.meta ?? { type: "Uint8Array", length: bytes.byteLength },
      id: item.id,
      length: bytes.byteLength
    });
    parts.push(bytes);
  }
  const header = { v: FRAME_VERSION, payload: cleanPayload, binaries: metas };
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
var decodeFrame = (data, binaryType = "uint8array") => {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes.byteLength < HEADER_LENGTH_BYTES) {
    throw new Error("Invalid frame: missing header length.");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerLength = view.getUint32(0, false);
  const headerStart = HEADER_LENGTH_BYTES;
  const headerEnd = headerStart + headerLength;
  if (headerLength === 0 || headerEnd > bytes.byteLength) {
    throw new Error("Invalid frame: bad header length.");
  }
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(headerStart, headerEnd)));
  if (header.v !== void 0 && header.v !== FRAME_VERSION) {
    throw new Error(`Unsupported frame version: ${header.v}.`);
  }
  if (!Array.isArray(header.binaries)) {
    throw new Error("Invalid frame: missing binary metadata.");
  }
  let offset = headerEnd;
  const binaries = [];
  for (const meta of header.binaries) {
    if (!meta || typeof meta.id !== "string" || !Number.isInteger(meta.length) || meta.length < 0) {
      throw new Error("Invalid frame: bad binary metadata.");
    }
    if (offset + meta.length > bytes.byteLength) {
      throw new Error("Invalid frame: truncated binary payload.");
    }
    const slice = bytes.slice(offset, offset + meta.length);
    offset += meta.length;
    const binaryMeta = meta.type ? {
      type: meta.type,
      length: meta.length,
      elementCount: meta.elementCount,
      littleEndian: meta.littleEndian,
      name: meta.name,
      mime: meta.mime
    } : void 0;
    if (binaryMeta) {
      binaries.push({ id: meta.id, data: slice, meta: binaryMeta });
    } else {
      let value = slice;
      if (binaryType === "arraybuffer") {
        value = slice.buffer;
      } else if (binaryType === "blob" && typeof Blob !== "undefined") {
        value = new Blob([slice]);
      }
      binaries.push({ id: meta.id, data: value });
    }
  }
  if (offset !== bytes.byteLength) {
    throw new Error("Invalid frame: unexpected trailing bytes.");
  }
  return restoreBinary(header.payload, binaries);
};
export {
  BINARY_PLACEHOLDER_PREFIX,
  binaryCodec_exports as BinaryCodec,
  QrpcError,
  QrpcErrorCode,
  wsFrame_exports as WsFrame,
  decodeFrame,
  encodeFrame,
  httpStatusForError,
  toUint8Array
};
//# sourceMappingURL=protocol.mjs.map
