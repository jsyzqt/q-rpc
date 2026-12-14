var __require = /* @__PURE__ */ ((x) => typeof require !== "undefined" ? require : typeof Proxy !== "undefined" ? new Proxy(x, {
  get: (a, b) => (typeof require !== "undefined" ? require : a)[b]
}) : x)(function(x) {
  if (typeof require !== "undefined") return require.apply(this, arguments);
  throw Error('Dynamic require of "' + x + '" is not supported');
});

// src/errors.ts
var QrpcErrorCode = {
  INVALID_REQUEST: 1e3,
  UNSUPPORTED_VERSION: 1001,
  METHOD_NOT_FOUND: 1002,
  SERVICE_NOT_FOUND: 1003,
  DUPLICATE_REQUEST_ID: 1004,
  CANCELLED: 1005,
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

// src/utils/serializationError.ts
var isError = (e) => {
  return e instanceof Error || !!e && typeof e.message === "string" && typeof e.stack === "string";
};
var defaultIncludeStack = () => {
  try {
    return !(typeof process !== "undefined" && process.env && process.env.NODE_ENV === "production");
  } catch (e) {
    return true;
  }
};
var serializationError = (e, options) => {
  if (e === void 0 || e === null) {
    return `Remote call failed with ${String(e)}.`;
  }
  if (isError(e)) {
    const includeStack = options?.includeStack ?? defaultIncludeStack();
    const propertyNames = Object.getOwnPropertyNames(e).filter((name) => name !== "stack" || includeStack);
    try {
      return JSON.stringify(e, propertyNames);
    } catch (serializationFailure) {
      return String(e.message ?? e);
    }
  }
  if (typeof e === "string") {
    return e || "Remote call failed with an empty error.";
  }
  try {
    const serialized = JSON.stringify(e);
    return serialized === void 0 ? String(e) : serialized;
  } catch (serializationFailure) {
    return String(e);
  }
};

// src/utils/typeCheck.ts
var expectedNameCache = /* @__PURE__ */ new WeakMap();
var getExpectedNames = (checkList) => {
  let names = expectedNameCache.get(checkList);
  if (!names) {
    names = new Set(checkList.map((v) => v.name));
    expectedNameCache.set(checkList, names);
  }
  return names;
};
var checkVariableType = (data, checkList) => {
  if (data === void 0 || data === null) {
    throw new Error("Request input data is undefined.");
  }
  if (typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Request input data should be an object.");
  }
  const expectedNames = getExpectedNames(checkList);
  const unexpectedNames = Object.keys(data).filter((name) => !expectedNames.has(name));
  if (unexpectedNames.length > 0) {
    throw new Error(`Unexcept variable in request input, which are ${JSON.stringify(unexpectedNames)}`);
  }
  for (const unit of checkList) {
    const value = data[unit.name];
    if (value === void 0) {
      throw new Error(`Request input variable check error. '${unit.name}' is missing.`);
    }
    if (unit.type === "array") {
      if (!Array.isArray(value)) {
        throw new Error(`Request input variable type check error. Type of '${unit.name}' should be 'array'.`);
      }
    } else if (typeof value !== unit.type) {
      throw new Error(`Request input variable type check error. Type of '${unit.name}' should be '${unit.type}'.`);
    }
  }
  return true;
};

// src/remote.ts
var rpcContextStorage;
try {
  const req = typeof __require === "function" ? __require : void 0;
  if (req) {
    const { AsyncLocalStorage } = req("async_hooks");
    const storage = new AsyncLocalStorage();
    rpcContextStorage = {
      run: (store, callback) => storage.run(store, callback),
      getStore: () => storage.getStore()
    };
  }
} catch (e) {
  rpcContextStorage = void 0;
}
var getRpcContext = () => rpcContextStorage?.getStore();
var qRPCServer = class {
  constructor(registerService, options = {}) {
    this.registerService = registerService;
    this.checkTypeList = [
      {
        name: "mjRPCClient",
        type: "string"
      },
      {
        name: "method",
        type: "string"
      },
      {
        name: "args",
        type: "array"
      },
      {
        name: "additionID",
        type: "string"
      },
      {
        name: "id",
        type: "string"
      }
    ];
    this.supportedClientVersions = options.supportedClientVersions;
    const collected = this.collectMethods();
    if (options.methods) {
      const allowed = new Set(options.methods);
      this.serviceMethods = collected.filter((name) => typeof name === "string" && allowed.has(name));
    } else {
      this.serviceMethods = collected;
    }
    this.installContextAccessor();
  }
  collectMethods() {
    const methods = /* @__PURE__ */ new Set();
    let proto = Object.getPrototypeOf(this.registerService);
    while (proto && proto !== Object.prototype) {
      for (const name of Reflect.ownKeys(proto)) {
        if (name === "constructor") {
          continue;
        }
        const descriptor = Object.getOwnPropertyDescriptor(proto, name);
        if (descriptor && typeof descriptor.value === "function") {
          methods.add(name);
        }
      }
      proto = Object.getPrototypeOf(proto);
    }
    for (const name of Object.keys(this.registerService)) {
      const descriptor = Object.getOwnPropertyDescriptor(this.registerService, name);
      if (descriptor && typeof descriptor.value === "function") {
        methods.add(name);
      }
    }
    return [...methods];
  }
  installContextAccessor() {
    if (!rpcContextStorage) {
      return;
    }
    const descriptor = Object.getOwnPropertyDescriptor(this.registerService, "__innerRpcObjects");
    if (descriptor && descriptor.get === void 0) {
      return;
    }
    Object.defineProperty(this.registerService, "__innerRpcObjects", {
      configurable: true,
      enumerable: false,
      get: () => rpcContextStorage?.getStore() ?? [],
      set: () => {
      }
    });
  }
  regSev() {
    return this.registerService;
  }
  checkRequestType(reqData) {
    if (this.supportedClientVersions && reqData && !this.supportedClientVersions.includes(reqData.mjRPCClient)) {
      throw new QrpcError({
        code: QrpcErrorCode.UNSUPPORTED_VERSION,
        message: `Unsupported client version '${reqData.mjRPCClient}'. Supported: ${this.supportedClientVersions.join(", ")}.`,
        origin: "protocol"
      });
    }
    try {
      return checkVariableType(reqData, this.checkTypeList);
    } catch (e) {
      throw new QrpcError({
        code: QrpcErrorCode.INVALID_REQUEST,
        message: e?.message ?? "Invalid request.",
        origin: "protocol"
      });
    }
  }
  // private checkRequestType(reqData: rpcRequest) {
  //     let checkIndex: VariableCheckListType[] = [
  //         {
  //             name: 'mjRPCClient',
  //             type: 'string'
  //         },
  //         {
  //             name: 'method',
  //             type: 'string'
  //         },
  //         {
  //             name: 'args',
  //             type: 'array'
  //         },
  //         {
  //             name: 'additionID',
  //             type: 'string'
  //         },
  //         {
  //             name: 'id',
  //             type: 'string'
  //         }
  //     ];
  //     const checkIndexName = checkIndex.map(v => v.name);
  //     let toDeleteUnacceptVariableNames: string[] = [];
  //     if (reqData) {
  //         let i: keyof rpcRequest;
  //         for (i in reqData) {
  //             const tI = checkIndexName.findIndex(v => v === i);
  //             if (tI > -1) {
  //                 const tType = checkIndex[tI].type;
  //                 if (tType === 'array' && Array.isArray(reqData[i])) {
  //                     checkIndex[tI]['checked'] = true;
  //                 } else if (typeof reqData[i] === tType) {
  //                     checkIndex[tI]['checked'] = true;
  //                 } else {
  //                     throw new Error(`Request input variable type check error. Type of '${i}' shoud be '${tType}'.`);
  //                 }
  //             } else {
  //                 toDeleteUnacceptVariableNames.push(i);
  //             }
  //         }
  //         if (toDeleteUnacceptVariableNames.length > 0) {
  //             for (let j in toDeleteUnacceptVariableNames) {
  //                 // @ts-ignore
  //                 delete reqData[j];
  //             }
  //             throw new Error(`Unexcept variable in request input, which are ${JSON.stringify(toDeleteUnacceptVariableNames)}`);
  //         }
  //         for (let k in checkIndex) {
  //             if (!checkIndex[k].checked) {
  //                 throw new Error(`Request input variable type check error. Type of '${checkIndex[k].name}' unfound'.`);
  //             }
  //         }
  //     } else {
  //         throw new Error(`Request input data is undefined.`);
  //     }
  //     return true;
  // }
  async parseMethod(reqData, ...args) {
    for (let methodName of this.serviceMethods) {
      if (methodName === reqData.method) {
        try {
          const context = [...args];
          const invoke = async () => {
            this.registerService.__innerRpcObjects = context;
            return await Reflect.apply(this.registerService[methodName], this.registerService, [...reqData.args]);
          };
          const re = rpcContextStorage ? await rpcContextStorage.run(context, invoke) : await invoke();
          return {
            isErr: false,
            remoteReturned: re
          };
        } catch (e) {
          if (e instanceof QrpcError) {
            return { isErr: true, error: { ...e.toInfo(), origin: "remote" } };
          }
          return {
            isErr: true,
            error: {
              code: QrpcErrorCode.INTERNAL_ERROR,
              message: e?.message ?? "Function throw an error.",
              origin: "remote",
              data: serializationError(e)
            }
          };
        }
      }
    }
    return {
      isErr: true,
      error: {
        code: QrpcErrorCode.METHOD_NOT_FOUND,
        message: "No specified Method.",
        origin: "remote"
      }
    };
  }
};

// src/registry.ts
var toDispatcher = (service, options) => {
  if (service && typeof service.parseMethod === "function" && typeof service.checkRequestType === "function") {
    return service;
  }
  return new qRPCServer(service, options);
};
var QrpcServiceRegistry = class {
  constructor() {
    this.dispatchers = /* @__PURE__ */ new Map();
  }
  /** Register a service (object or existing qRPCServer) for an `additionID`. */
  register(additionID, service, options) {
    this.dispatchers.set(additionID, toDispatcher(service, options));
    return this;
  }
  /** Fallback service used when no `additionID` matches. */
  setDefault(service, options) {
    this.fallback = toDispatcher(service, options);
    return this;
  }
  has(additionID) {
    return this.dispatchers.has(additionID);
  }
  resolve(additionID) {
    return this.dispatchers.get(additionID) ?? this.fallback;
  }
  checkRequestType(reqData) {
    const dispatcher = this.resolve(reqData.additionID);
    return dispatcher ? dispatcher.checkRequestType(reqData) : true;
  }
  parseMethod(reqData, ...args) {
    const dispatcher = this.resolve(reqData.additionID);
    if (!dispatcher) {
      return Promise.resolve({
        isErr: true,
        error: {
          code: QrpcErrorCode.SERVICE_NOT_FOUND,
          message: `No service registered for additionID '${reqData.additionID}'.`,
          origin: "remote"
        }
      });
    }
    return dispatcher.parseMethod(reqData, ...args);
  }
};

// src/remote-channel/dispatch.ts
var rpcErrorResponse = (e, errMsg = "Error occours when handling request data.") => {
  if (e instanceof QrpcError) {
    return { isErr: true, error: e.toInfo() };
  }
  return {
    isErr: true,
    error: {
      code: QrpcErrorCode.INTERNAL_ERROR,
      message: errMsg,
      origin: "remote",
      data: serializationError(e)
    }
  };
};
var dispatchRequest = async (qrpcServer, request, ...context) => {
  try {
    qrpcServer.checkRequestType(request);
    return await qrpcServer.parseMethod(request, ...context);
  } catch (e) {
    return rpcErrorResponse(e);
  }
};

// src/remote-channel/qrpcParser.ts
import { Readable } from "stream";
import bodyParser from "body-parser";
import asyncHandler from "express-async-handler";
import multer from "multer";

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

// src/remote-channel/qrpcParser.ts
var DEFAULT_MULTER_LIMITS = {
  fileSize: 50 * 1024 * 1024,
  // 50 MiB per file
  files: 100,
  fields: 100,
  parts: 200
};
var createMultipartParser = (options) => multer({
  ...options,
  limits: {
    ...DEFAULT_MULTER_LIMITS,
    ...options?.limits ?? {}
  }
});
var DEFAULT_BODY_PARSER_LIMIT = "50mb";
var createBodyParserOptions = (options) => {
  if (!options) {
    return { limit: DEFAULT_BODY_PARSER_LIMIT };
  }
  return { limit: DEFAULT_BODY_PARSER_LIMIT, ...options };
};
var isMultipartRequest = (req) => {
  const contentType = String(req.headers?.["content-type"] ?? "");
  return contentType.includes("multipart/form-data");
};
var respond = async (res, rpcRes) => {
  if (rpcRes.isErr && rpcRes.error && !res.headersSent) {
    res.status(httpStatusForError(rpcRes.error.code));
    res.setHeader("X-Qrpc-Error", String(rpcRes.error.code));
  }
  const { payload, binaries } = extractBinary(rpcRes);
  if (binaries.length === 0) {
    res.json(payload);
    return;
  }
  const form = new FormData();
  for (const item of binaries) {
    form.append(item.id, toBlob(item.data), item.id);
  }
  if (binaries.length > 0) {
    form.append("rpc-meta", JSON.stringify(binaries.map((item) => ({
      id: item.id,
      ...item.meta ?? {}
    }))));
  }
  form.append("rpc-json", JSON.stringify(payload));
  const response = new Response(form);
  res.setHeader("Content-Type", response.headers.get("content-type") || "multipart/form-data");
  if (!response.body) {
    res.end();
    return;
  }
  const stream = Readable.fromWeb(response.body);
  stream.on("error", () => {
    try {
      res.destroy();
    } catch (e) {
    }
  });
  stream.pipe(res);
};
var runMethods = async (qrpcServer, req, res, rpcReq) => {
  const re = await dispatchRequest(qrpcServer, rpcReq, req, res);
  await respond(res, re);
};
var decodeRequest = (req) => {
  if (isMultipartRequest(req)) {
    const raw = JSON.parse(req.body["rpc-json"]);
    const metaList = req.body["rpc-meta"] ? JSON.parse(req.body["rpc-meta"]) : [];
    const metaById = /* @__PURE__ */ new Map();
    for (const meta of metaList) {
      if (meta && meta.id) {
        metaById.set(meta.id, meta);
      }
    }
    const binaries = (req.files || []).map((f) => ({
      id: f.fieldname,
      data: f.buffer,
      meta: metaById.get(f.fieldname)
    }));
    return restoreBinary(raw, binaries);
  }
  return restoreBinary(req.body, []);
};
var QrpcParser = class {
  /**
   * Content-type aware middleware. Handles both `application/json` and
   * `multipart/form-data` requests, and returns binary responses as multipart.
   */
  static rpc(qrpcServer, bodyParserOptions, multerOptions) {
    return [
      createMultipartParser(multerOptions).any(),
      bodyParser.json(createBodyParserOptions(bodyParserOptions)),
      asyncHandler(async (req, res, next) => {
        let rpcReq;
        try {
          rpcReq = decodeRequest(req);
        } catch (e) {
          await respond(res, rpcErrorResponse(new QrpcError({
            code: QrpcErrorCode.SERIALIZATION_ERROR,
            message: "Error occours when checking input request data.",
            origin: "protocol",
            data: serializationError(e)
          })));
          return;
        }
        await runMethods(qrpcServer, req, res, rpcReq);
      })
    ];
  }
  static rpcJson(qrpcServer, bodyParserOptions) {
    return [
      bodyParser.json(createBodyParserOptions(bodyParserOptions)),
      asyncHandler(async (req, res, next) => {
        let rpcReq;
        try {
          rpcReq = decodeRequest(req);
        } catch (e) {
          await respond(res, rpcErrorResponse(new QrpcError({
            code: QrpcErrorCode.SERIALIZATION_ERROR,
            message: "Error occours when checking input request data.",
            origin: "protocol",
            data: serializationError(e)
          })));
          return;
        }
        await runMethods(qrpcServer, req, res, rpcReq);
      })
    ];
  }
  static rpcMultipart(qrpcServer, multerOptions) {
    return [
      createMultipartParser(multerOptions).any(),
      asyncHandler(async (req, res, next) => {
        let rpcReq;
        try {
          rpcReq = decodeRequest(req);
        } catch (e) {
          await respond(res, rpcErrorResponse(new QrpcError({
            code: QrpcErrorCode.SERIALIZATION_ERROR,
            message: "Error occours when checking input request data.",
            origin: "protocol",
            data: serializationError(e)
          })));
          return;
        }
        await runMethods(qrpcServer, req, res, rpcReq);
      })
    ];
  }
};

// src/remote-channel/httpServer.ts
var HttpServerTransport = class {
  constructor(qrpcServer, options = {}) {
    this.type = "http";
    this.supportsServerPush = false;
    this.middleware = QrpcParser.rpc(qrpcServer, options.bodyParserOptions, options.multerOptions);
  }
  close(callback) {
    callback?.();
  }
};

// src/remote-channel/wsServer.ts
import { WebSocketServer, WebSocket } from "ws";

// src/utils/wsFrame.ts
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

// src/wsProtocol.ts
var QRPC_PROTOCOL_VERSION = 2;
var isQrpcMessageV2 = (value) => {
  return !!value && typeof value === "object" && value.v === QRPC_PROTOCOL_VERSION && typeof value.type === "string";
};

// src/remote-channel/wsServer.ts
var WsConnection = class {
  constructor(socket, pushTimeout, maxPendingPushes) {
    this.socket = socket;
    this.pushTimeout = pushTimeout;
    this.maxPendingPushes = maxPendingPushes;
    this.id = getUniqueID();
    this.alive = true;
    this.inflight = /* @__PURE__ */ new Map();
    this.pending = /* @__PURE__ */ new Map();
    this.streams = /* @__PURE__ */ new Map();
    // Serialize sends per connection; awaiting the socket send callback applies
    // backpressure so large payloads / slow clients do not grow memory unbounded.
    this.sendChain = Promise.resolve();
  }
  call(method, args = [], additionID = "server") {
    if (this.pending.size >= this.maxPendingPushes) {
      return Promise.reject(new QrpcError({
        code: QrpcErrorCode.OVERLOADED,
        message: `Too many pending push calls (${this.pending.size}).`,
        origin: "transport"
      }));
    }
    let id = `srv_${getUniqueID()}`;
    while (this.pending.has(id)) {
      id = `srv_${getUniqueID()}`;
    }
    const message = {
      v: QRPC_PROTOCOL_VERSION,
      type: "call",
      id,
      service: additionID,
      method,
      args,
      meta: this.pushTimeout > 0 ? { timeout: this.pushTimeout } : void 0
    };
    return new Promise((resolve, reject) => {
      const entry = { resolve, reject };
      if (this.pushTimeout > 0) {
        entry.timer = setTimeout(() => {
          this.pending.delete(id);
          reject(new QrpcError({
            code: QrpcErrorCode.TIMEOUT,
            message: `Server push timeout after ${this.pushTimeout}ms.`,
            origin: "transport"
          }));
        }, this.pushTimeout);
      }
      this.pending.set(id, entry);
      this.send(message).then(
        () => {
        },
        (e) => {
          this.pending.delete(id);
          if (entry.timer) {
            clearTimeout(entry.timer);
          }
          reject(e);
        }
      );
    });
  }
  openStream(meta) {
    const id = `stream_${getUniqueID()}`;
    let seq = 0;
    const state = { closed: false };
    this.streams.set(id, state);
    void this.send({
      v: QRPC_PROTOCOL_VERSION,
      type: "stream-open",
      id,
      meta
    }).catch(() => {
      state.closed = true;
      this.streams.delete(id);
    });
    return {
      id,
      write: async (data) => {
        if (state.closed) {
          return;
        }
        await this.send({
          v: QRPC_PROTOCOL_VERSION,
          type: "stream-data",
          id,
          seq: seq++,
          data
        });
      },
      end: async (error) => {
        if (state.closed) {
          return;
        }
        state.closed = true;
        this.streams.delete(id);
        await this.send({
          v: QRPC_PROTOCOL_VERSION,
          type: "stream-end",
          id,
          seq,
          error
        });
      }
    };
  }
  handleStreamCancel(id) {
    const state = this.streams.get(id);
    if (state) {
      state.closed = true;
      this.streams.delete(id);
    }
  }
  sendRaw(message) {
    return this.send(message);
  }
  close(code, reason) {
    this.socket.close(code, reason);
  }
  async sendResult(id, response) {
    const message = response.isErr ? {
      v: QRPC_PROTOCOL_VERSION,
      type: "result",
      id,
      error: response.error
    } : {
      v: QRPC_PROTOCOL_VERSION,
      type: "result",
      id,
      result: response.remoteReturned
    };
    await this.send(message);
  }
  handleResult(id, message) {
    const entry = this.pending.get(id);
    if (!entry) {
      return;
    }
    this.pending.delete(id);
    if (entry.timer) {
      clearTimeout(entry.timer);
    }
    entry.resolve(message.error ? { isErr: true, error: message.error } : { isErr: false, remoteReturned: message.result });
  }
  rejectAll(reason) {
    for (const entry of this.pending.values()) {
      if (entry.timer) {
        clearTimeout(entry.timer);
      }
      entry.reject(reason);
    }
    this.pending.clear();
    for (const state of this.streams.values()) {
      state.closed = true;
    }
    this.streams.clear();
  }
  send(message) {
    const run = this.sendChain.then(
      () => this.writeEncoded(message),
      () => this.writeEncoded(message)
    );
    this.sendChain = run.then(() => void 0, () => void 0);
    return run;
  }
  async writeEncoded(message) {
    const frame = await encodeFrame(message);
    await this.writeFrame(frame);
  }
  writeFrame(frame) {
    if (this.socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new QrpcError({
        code: QrpcErrorCode.CONNECTION_CLOSED,
        message: "WebSocket is not open.",
        origin: "transport"
      }));
    }
    return new Promise((resolve, reject) => {
      this.socket.send(frame, (err) => err ? reject(err) : resolve());
    });
  }
};
var QrpcWsServer = class {
  constructor(qrpcServer, options = {}) {
    this.qrpcServer = qrpcServer;
    this.type = "websocket";
    this.supportsServerPush = true;
    this.connections = /* @__PURE__ */ new Map();
    this.createContext = options.createContext;
    this.verifyClient = options.verifyClient;
    this.allowedOrigins = options.allowedOrigins;
    this.pushTimeout = options.pushTimeout ?? 3e4;
    this.maxPendingPushes = options.maxPendingPushes ?? 1024;
    this.maxConcurrentCalls = options.maxConcurrentCalls ?? 32;
    this.heartbeatInterval = options.heartbeatInterval ?? 0;
    if (options.wss) {
      this.wss = options.wss;
      this.ownsWss = false;
    } else {
      this.wss = new WebSocketServer({
        server: options.server,
        path: options.path ?? "/rpc",
        maxPayload: options.maxPayload,
        perMessageDeflate: options.perMessageDeflate,
        verifyClient: (info) => this.verifyHandshake({
          origin: info.origin,
          secure: info.secure,
          req: info.req
        })
      });
      this.ownsWss = true;
    }
    this.wss.on("connection", (socket, req) => this.onConnection(socket, req));
  }
  verifyHandshake(info) {
    if (!this.isOriginAllowed(info.origin)) {
      return false;
    }
    if (this.verifyClient && !this.verifyClient(info)) {
      return false;
    }
    return true;
  }
  isOriginAllowed(origin) {
    const allowed = this.allowedOrigins;
    if (!allowed) {
      return true;
    }
    if (typeof allowed === "function") {
      return allowed(origin);
    }
    if (allowed instanceof RegExp) {
      return typeof origin === "string" && allowed.test(origin);
    }
    if (allowed.includes("*")) {
      return true;
    }
    return typeof origin === "string" && allowed.includes(origin);
  }
  get server() {
    return this.wss;
  }
  getConnections() {
    return [...this.connections.values()];
  }
  /** Push a call to a single connected client. */
  call(connectionId, method, args = [], additionID) {
    const connection = this.connections.get(connectionId);
    if (!connection) {
      return Promise.reject(new Error(`Unknown connection '${connectionId}'.`));
    }
    return connection.call(method, args, additionID);
  }
  /** Push a call to every connected client. Rejected pushes become error responses. */
  async broadcast(method, args = [], additionID) {
    const results = await Promise.allSettled(
      [...this.connections.values()].map((connection) => connection.call(method, args, additionID))
    );
    return results.map((result) => result.status === "fulfilled" ? result.value : rpcErrorResponse(result.reason));
  }
  close(callback) {
    for (const connection of this.connections.values()) {
      connection.socket.close();
    }
    if (this.ownsWss) {
      this.wss.close(callback);
    } else {
      callback?.();
    }
  }
  onConnection(socket, req) {
    if (!this.verifyHandshake({
      origin: req.headers.origin,
      secure: !!req.socket.encrypted,
      req
    })) {
      try {
        socket.close(1008, "origin not allowed");
      } catch (closeError) {
      }
      return;
    }
    const connection = new WsConnection(socket, this.pushTimeout, this.maxPendingPushes);
    try {
      connection.context = this.createContext?.(socket, req, connection);
    } catch (e) {
      try {
        socket.close(1011, "context error");
      } catch (closeError) {
      }
      return;
    }
    this.connections.set(connection.id, connection);
    socket.on("message", (data) => {
      void this.handleMessage(connection, data).catch(() => {
      });
    });
    socket.on("error", () => {
      this.connections.delete(connection.id);
      connection.rejectAll(new QrpcError({
        code: QrpcErrorCode.CONNECTION_CLOSED,
        message: "Connection error.",
        origin: "transport"
      }));
    });
    socket.on("close", () => {
      this.connections.delete(connection.id);
      connection.rejectAll(new QrpcError({
        code: QrpcErrorCode.CONNECTION_CLOSED,
        message: "Connection closed.",
        origin: "transport"
      }));
    });
    if (this.heartbeatInterval > 0) {
      this.startServerHeartbeat(connection, socket);
    }
  }
  startServerHeartbeat(connection, socket) {
    const timer = setInterval(() => {
      if (!connection.alive) {
        try {
          socket.terminate();
        } catch (e) {
        }
        clearInterval(timer);
        return;
      }
      connection.alive = false;
      void connection.sendRaw({
        v: QRPC_PROTOCOL_VERSION,
        type: "ping",
        id: getUniqueID()
      }).catch(() => void 0);
    }, this.heartbeatInterval);
    if (typeof timer.unref === "function") {
      timer.unref();
    }
    socket.on("close", () => clearInterval(timer));
  }
  async handleMessage(connection, data) {
    let message;
    try {
      const bytes = await toUint8Array(data);
      message = decodeFrame(bytes);
    } catch (e) {
      try {
        connection.socket.close(1002, "invalid frame");
      } catch (closeError) {
      }
      return;
    }
    if (!isQrpcMessageV2(message)) {
      try {
        connection.socket.close(1002, "invalid message");
      } catch (closeError) {
      }
      return;
    }
    switch (message.type) {
      case "result":
        connection.handleResult(message.id, message);
        return;
      case "call":
        await this.handleCall(connection, message);
        return;
      case "notify":
        this.handleNotify(connection, message);
        return;
      case "cancel":
        await this.handleCancel(connection, message);
        return;
      case "ping":
        await connection.sendRaw({
          v: QRPC_PROTOCOL_VERSION,
          type: "pong",
          id: message.id
        });
        return;
      case "pong":
        connection.alive = true;
        return;
      case "stream-cancel":
        connection.handleStreamCancel(message.id);
        return;
      default:
        return;
    }
  }
  async handleCall(connection, message) {
    if (connection.inflight.size >= this.maxConcurrentCalls) {
      await connection.sendResult(message.id, {
        isErr: true,
        error: {
          code: QrpcErrorCode.OVERLOADED,
          message: `Too many concurrent calls (${connection.inflight.size}).`,
          origin: "remote"
        }
      });
      return;
    }
    const controller = new AbortController();
    connection.inflight.set(message.id, { controller });
    const request = {
      mjRPCClient: "2.0",
      method: message.method,
      args: message.args ?? [],
      additionID: message.service ?? "default",
      id: message.id
    };
    try {
      const response = await dispatchRequest(
        this.qrpcServer,
        request,
        connection.context,
        connection,
        { signal: controller.signal, meta: message.meta }
      );
      if (!controller.signal.aborted) {
        await connection.sendResult(message.id, response);
      }
    } finally {
      connection.inflight.delete(message.id);
    }
  }
  handleNotify(connection, message) {
    const request = {
      mjRPCClient: "2.0",
      method: message.method,
      args: message.args ?? [],
      additionID: message.service ?? "default",
      id: `notify_${getUniqueID()}`
    };
    void dispatchRequest(
      this.qrpcServer,
      request,
      connection.context,
      connection,
      { meta: message.meta, notify: true }
    ).catch(() => void 0);
  }
  async handleCancel(connection, message) {
    const record = connection.inflight.get(message.id);
    if (!record) {
      await connection.sendRaw({
        v: QRPC_PROTOCOL_VERSION,
        type: "cancel-ack",
        id: message.id,
        status: "unknown"
      });
      return;
    }
    record.controller.abort();
    await connection.sendRaw({
      v: QRPC_PROTOCOL_VERSION,
      type: "cancel-ack",
      id: message.id,
      status: "cancelled"
    });
  }
};

// src/transport-server.ts
function createServerTransport(qrpcServer, options) {
  if (options.type === "websocket") {
    return new QrpcWsServer(qrpcServer, options);
  }
  return new HttpServerTransport(qrpcServer, options);
}
export {
  HttpServerTransport,
  QrpcError,
  QrpcErrorCode,
  QrpcParser,
  QrpcServiceRegistry,
  QrpcWsServer,
  qRPCServer as Server,
  createServerTransport,
  dispatchRequest,
  getRpcContext,
  httpStatusForError,
  qRPCServer,
  rpcErrorResponse
};
//# sourceMappingURL=server.mjs.map
