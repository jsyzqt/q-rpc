import { createRequire as __qrpcCreateRequire } from 'node:module'; const require = __qrpcCreateRequire(import.meta.url);
var __defProp = Object.defineProperty;
var __require = /* @__PURE__ */ ((x) => typeof require !== "undefined" ? require : typeof Proxy !== "undefined" ? new Proxy(x, {
  get: (a, b) => (typeof require !== "undefined" ? require : a)[b]
}) : x)(function(x) {
  if (typeof require !== "undefined") return require.apply(this, arguments);
  throw Error('Dynamic require of "' + x + '" is not supported');
});
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// src/context.ts
var CALL_CONTEXT_MARKER = /* @__PURE__ */ Symbol("qrpc.callContext");
var CALL_REPLAYED_MARKER = /* @__PURE__ */ Symbol("qrpc.callReplayed");
var CALL_POLICY_RUNTIME_MARKER = /* @__PURE__ */ Symbol("qrpc.callPolicyRuntime");
var markCallContext = (context) => {
  Object.defineProperty(context, CALL_CONTEXT_MARKER, {
    value: true,
    enumerable: false
  });
  return context;
};
var isQrpcCallContext = (value) => {
  return !!value && typeof value === "object" && value[CALL_CONTEXT_MARKER] === true;
};
var markCallReplayed = (context) => {
  Object.defineProperty(context, CALL_REPLAYED_MARKER, {
    value: true,
    enumerable: false,
    configurable: true
  });
};
var isCallReplayed = (context) => {
  return !!context && context[CALL_REPLAYED_MARKER] === true;
};
var setCallPolicyRuntime = (context, runtime) => {
  Object.defineProperty(context, CALL_POLICY_RUNTIME_MARKER, {
    value: runtime,
    enumerable: false,
    configurable: true
  });
};
var getCallPolicyRuntime = (context) => {
  return context ? context[CALL_POLICY_RUNTIME_MARKER] : void 0;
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
var getRpcContext = () => rpcContextStorage?.getStore()?.args;
var getRpcCallContext = () => rpcContextStorage?.getStore()?.call;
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
      get: () => rpcContextStorage?.getStore()?.args ?? [],
      set: () => {
      }
    });
  }
  regSev() {
    return this.registerService;
  }
  /** Resolve the canonical route and method allowlist without executing it. */
  resolveRoute(reqData) {
    const method = reqData.method;
    const callable = this.serviceMethods.some((name) => name === method);
    return {
      service: reqData.additionID,
      method,
      found: true,
      callable
    };
  }
  validatePolicySupport() {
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
  /**
   * Low-level method execution entry. In protected deployments transports must
   * use dispatchCall/dispatchRequest so validation, route resolution and
   * policy hooks run before this method; direct calls bypass ServerPolicy.
   */
  async parseMethod(reqData, ...args) {
    for (let methodName of this.serviceMethods) {
      if (methodName === reqData.method) {
        try {
          const call = args.find(isQrpcCallContext);
          const contextArgs = args.filter((arg) => !isQrpcCallContext(arg));
          const store = { args: contextArgs, call };
          const invoke = async () => {
            this.registerService.__innerRpcObjects = contextArgs;
            return await Reflect.apply(this.registerService[methodName], this.registerService, [...reqData.args]);
          };
          const re = rpcContextStorage ? await rpcContextStorage.run(store, invoke) : await invoke();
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

// src/utils/random-id.ts
var counter = 0;
var instanceId = Math.random().toString(36).slice(2, 10) || "inst";
var MAX_COUNTER = 2147483647;
var getUniqueID = () => {
  counter = counter >= MAX_COUNTER ? 1 : counter + 1;
  return `${Date.now().toString(36)}-${counter.toString(36)}-${instanceId}`;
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

// src/utils/taskDigest.ts
var TASK_DIGEST_VERSION = 1;
var toHex = (bytes) => {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
};
var utf8Bytes = (value) => {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(value);
  }
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(value, "utf8"));
  }
  const encoded = unescape(encodeURIComponent(value));
  const bytes = new Uint8Array(encoded.length);
  for (let i = 0; i < encoded.length; i++) {
    bytes[i] = encoded.charCodeAt(i);
  }
  return bytes;
};
var SHA256_K = new Uint32Array([
  1116352408,
  1899447441,
  3049323471,
  3921009573,
  961987163,
  1508970993,
  2453635748,
  2870763221,
  3624381080,
  310598401,
  607225278,
  1426881987,
  1925078388,
  2162078206,
  2614888103,
  3248222580,
  3835390401,
  4022224774,
  264347078,
  604807628,
  770255983,
  1249150122,
  1555081692,
  1996064986,
  2554220882,
  2821834349,
  2952996808,
  3210313671,
  3336571891,
  3584528711,
  113926993,
  338241895,
  666307205,
  773529912,
  1294757372,
  1396182291,
  1695183700,
  1986661051,
  2177026350,
  2456956037,
  2730485921,
  2820302411,
  3259730800,
  3345764771,
  3516065817,
  3600352804,
  4094571909,
  275423344,
  430227734,
  506948616,
  659060556,
  883997877,
  958139571,
  1322822218,
  1537002063,
  1747873779,
  1955562222,
  2024104815,
  2227730452,
  2361852424,
  2428436474,
  2756734187,
  3204031479,
  3329325298
]);
var rotr = (value, bits) => value >>> bits | value << 32 - bits;
var sha256Hex = (input) => {
  const bytes = utf8Bytes(input);
  const bitLength = bytes.length * 8;
  const paddedLength = bytes.length + 9 + 63 >> 6 << 6;
  const data = new Uint8Array(paddedLength);
  data.set(bytes);
  data[bytes.length] = 128;
  const view = new DataView(data.buffer);
  const highBits = Math.floor(bitLength / 4294967296);
  const lowBits = bitLength >>> 0;
  view.setUint32(paddedLength - 8, highBits, false);
  view.setUint32(paddedLength - 4, lowBits, false);
  const h = new Uint32Array([
    1779033703,
    3144134277,
    1013904242,
    2773480762,
    1359893119,
    2600822924,
    528734635,
    1541459225
  ]);
  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ w[i - 15] >>> 3;
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ w[i - 2] >>> 10;
      w[i] = w[i - 16] + s0 + w[i - 7] + s1 >>> 0;
    }
    let a = h[0], b = h[1], c = h[2], d = h[3];
    let e = h[4], f = h[5], g = h[6], hh = h[7];
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = e & f ^ ~e & g;
      const temp1 = hh + S1 + ch + SHA256_K[i] + w[i] >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = a & b ^ a & c ^ b & c;
      const temp2 = S0 + maj >>> 0;
      hh = g;
      g = f;
      f = e;
      e = d + temp1 >>> 0;
      d = c;
      c = b;
      b = a;
      a = temp1 + temp2 >>> 0;
    }
    h[0] = h[0] + a >>> 0;
    h[1] = h[1] + b >>> 0;
    h[2] = h[2] + c >>> 0;
    h[3] = h[3] + d >>> 0;
    h[4] = h[4] + e >>> 0;
    h[5] = h[5] + f >>> 0;
    h[6] = h[6] + g >>> 0;
    h[7] = h[7] + hh >>> 0;
  }
  return [...h].map((v) => v.toString(16).padStart(8, "0")).join("");
};
var binaryBytes = (value) => {
  if (typeof Buffer !== "undefined" && Buffer.isBuffer(value)) {
    return { type: "Buffer", bytes: new Uint8Array(value.buffer, value.byteOffset, value.byteLength) };
  }
  if (value instanceof ArrayBuffer) {
    return { type: "ArrayBuffer", bytes: new Uint8Array(value) };
  }
  if (ArrayBuffer.isView(value)) {
    if (value instanceof DataView) {
      return { type: "DataView", bytes: new Uint8Array(value.buffer, value.byteOffset, value.byteLength) };
    }
    const ctorName = value?.constructor?.name ?? "Uint8Array";
    return { type: ctorName, bytes: new Uint8Array(value.buffer, value.byteOffset, value.byteLength) };
  }
  return void 0;
};
var quote = (value) => JSON.stringify(value);
var encodeValue = async (value, ancestors) => {
  if (value === null || value === void 0) {
    return value === null ? '["null"]' : '["undefined"]';
  }
  const type = typeof value;
  if (type === "boolean") {
    return `["boolean",${value ? "true" : "false"}]`;
  }
  if (type === "number") {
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
  if (type === "bigint") {
    return `["bigint",${quote(value.toString())}]`;
  }
  if (type === "string") {
    if (value.startsWith(BINARY_PLACEHOLDER_PREFIX)) {
      return '["binary-placeholder"]';
    }
    return `["string",${quote(value)}]`;
  }
  if (type !== "object") {
    throw new QrpcError({
      code: QrpcErrorCode.INVALID_REQUEST,
      message: `Unsupported task argument type '${type}'.`,
      origin: "remote"
    });
  }
  if (ancestors.has(value)) {
    throw new QrpcError({
      code: QrpcErrorCode.INVALID_REQUEST,
      message: "Circular task argument.",
      origin: "remote"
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
    if (typeof Blob !== "undefined" && value instanceof Blob) {
      const isFile = typeof File !== "undefined" && value instanceof File;
      const buffer = await value.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      const name = isFile ? value.name : "";
      return `["binary",${quote(isFile ? "File" : "Blob")},${bytes.length},${quote(value.type ?? "")},${quote(name)},${quote(toHex(bytes))}]`;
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
      return `["array",[${items.join(",")}]]`;
    }
    if (value instanceof Map) {
      const entries2 = [];
      for (const [key, item] of value.entries()) {
        entries2.push(`[${await encodeValue(key, ancestors)},${await encodeValue(item, ancestors)}]`);
      }
      entries2.sort();
      return `["map",[${entries2.join(",")}]]`;
    }
    if (value instanceof Set) {
      const items = [];
      for (const item of value.values()) {
        items.push(await encodeValue(item, ancestors));
      }
      items.sort();
      return `["set",[${items.join(",")}]]`;
    }
    const keys = Object.keys(value).sort();
    const entries = [];
    for (const key of keys) {
      entries.push(`${quote(key)}:${await encodeValue(value[key], ancestors)}`);
    }
    return `["object",{${entries.join(",")}}]`;
  } finally {
    ancestors.delete(value);
  }
};
var canonicalizeTaskArgs = async (value) => {
  return encodeValue(value, /* @__PURE__ */ new Set());
};
var computeTaskDigest = async (value) => {
  const canonical = await canonicalizeTaskArgs(value);
  return {
    version: TASK_DIGEST_VERSION,
    value: sha256Hex(`qrpc-task-digest-v${TASK_DIGEST_VERSION}\0${canonical}`)
  };
};
var taskDigestsEqual = (a, b) => {
  return !!a && !!b && a.version === b.version && a.value === b.value;
};

// src/policy.ts
var DEFAULT_POLICY_TIMEOUT_MS = 1e4;
var DEFAULT_AFTER_CALL_TIMEOUT_MS = 1e3;
var DEFAULT_MAX_AUDIT_QUEUE = 256;
var BoundedAuditQueue = class {
  constructor(maxQueue) {
    this.maxQueue = maxQueue;
    this.queue = [];
    this.active = 0;
    this.dropped = 0;
    this.failures = 0;
    this.completed = 0;
  }
  enqueue(task) {
    if (this.maxQueue > 0 && this.queue.length >= this.maxQueue) {
      this.dropped++;
      return { accepted: false, promise: Promise.resolve() };
    }
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
      resolve = res;
      reject = rej;
    });
    this.queue.push({ task, resolve, reject });
    this.drain();
    return { accepted: true, promise };
  }
  getStats() {
    return {
      active: this.active,
      queued: this.queue.length,
      dropped: this.dropped,
      failures: this.failures,
      completed: this.completed
    };
  }
  drain() {
    if (this.active > 0) {
      return;
    }
    const next = this.queue.shift();
    if (!next) {
      return;
    }
    this.active = 1;
    Promise.resolve().then(() => next.task()).then(
      () => {
        this.completed++;
        next.resolve();
      },
      (error) => {
        this.failures++;
        next.reject(error);
      }
    ).finally(() => {
      this.active = 0;
      this.drain();
    });
  }
};
var auditQueues = /* @__PURE__ */ new WeakMap();
var enqueueAuditHook = (policy, maxAuditQueue, task) => {
  let queue = auditQueues.get(policy);
  if (!queue || queue.maxQueue !== maxAuditQueue) {
    queue = new BoundedAuditQueue(maxAuditQueue);
    auditQueues.set(policy, queue);
  }
  return queue.enqueue(task);
};
var getPolicyAuditQueueStats = (policy) => {
  return auditQueues.get(policy)?.getStats();
};
var assertFunction = (value, name) => {
  if (typeof value !== "function") {
    throw new Error(`${name} must be a function.`);
  }
};
var validateDuration = (value, name, fallback) => {
  if (value === void 0) {
    return fallback;
  }
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${name} must be a non-negative finite number.`);
  }
  return value;
};
var validateDispatcherSupport = (dispatcher) => {
  const candidate = dispatcher;
  if (typeof candidate.validatePolicySupport === "function") {
    candidate.validatePolicySupport();
    return;
  }
  if (typeof candidate.resolveRoute !== "function") {
    throw new Error("Protected mode requires dispatcher.resolveRoute() or a route adapter.");
  }
};
var validatePolicyOptions = (options, dispatcher) => {
  const mode = options.policyMode ?? "disabled";
  if (mode !== "disabled" && mode !== "required") {
    throw new Error(`Unsupported policyMode '${String(mode)}'.`);
  }
  const hasPolicy = options.policy !== void 0;
  const hasTaskPolicy = options.taskPolicy !== void 0;
  if (mode === "required" || hasPolicy || hasTaskPolicy) {
    if (!hasPolicy || !hasTaskPolicy) {
      throw new Error("Protected mode requires both policy and taskPolicy.");
    }
    const policy = options.policy;
    assertFunction(policy.resolveContext, "policy.resolveContext");
    assertFunction(policy.beforeCall, "policy.beforeCall");
    if (policy.afterCall !== void 0) {
      assertFunction(policy.afterCall, "policy.afterCall");
    }
    if (policy.mapLegacyUser !== void 0) {
      assertFunction(policy.mapLegacyUser, "policy.mapLegacyUser");
    }
    if (options.logger !== void 0) {
      assertFunction(options.logger, "logger");
    }
    const taskPolicy = options.taskPolicy;
    assertFunction(taskPolicy.getTaskScope, "taskPolicy.getTaskScope");
    assertFunction(taskPolicy.authorizeTask, "taskPolicy.authorizeTask");
    if (taskPolicy.getTaskResourceId !== void 0) {
      assertFunction(taskPolicy.getTaskResourceId, "taskPolicy.getTaskResourceId");
    }
    if (dispatcher) {
      validateDispatcherSupport(dispatcher);
    }
  }
  return {
    enabled: hasPolicy && hasTaskPolicy,
    timeoutMs: validateDuration(options.policyTimeoutMs, "policyTimeoutMs", DEFAULT_POLICY_TIMEOUT_MS),
    afterCallTimeoutMs: validateDuration(
      options.afterCallTimeoutMs,
      "afterCallTimeoutMs",
      DEFAULT_AFTER_CALL_TIMEOUT_MS
    ),
    maxAuditQueue: validateDuration(
      options.maxAuditQueue,
      "maxAuditQueue",
      DEFAULT_MAX_AUDIT_QUEUE
    )
  };
};
var cloneAndFreeze = (value, seen) => {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (seen.has(value)) {
    return seen.get(value);
  }
  if (value instanceof Date) {
    return new Date(value.getTime());
  }
  const isArray = Array.isArray(value);
  const proto = Object.getPrototypeOf(value);
  if (!isArray && proto !== Object.prototype && proto !== null) {
    return value;
  }
  const out = isArray ? [] : {};
  seen.set(value, out);
  for (const key of Object.keys(value)) {
    Object.defineProperty(out, key, {
      value: cloneAndFreeze(value[key], seen),
      enumerable: true,
      configurable: true,
      writable: true
    });
  }
  return Object.freeze(out);
};
var snapshotContext = (value) => {
  if (value === null || typeof value !== "object") {
    return value;
  }
  return cloneAndFreeze(value, /* @__PURE__ */ new WeakMap());
};
var buildPolicyCall = (call, context, kind, args) => {
  const view = {
    requestId: call.requestId,
    service: call.service,
    method: call.method,
    transport: call.transport,
    taskId: call.taskId,
    idempotencyKey: call.idempotencyKey,
    deadline: call.deadline,
    signal: call.signal,
    meta: call.meta ? Object.freeze({ ...call.meta }) : void 0,
    user: call.user,
    startedAt: call.startedAt,
    context,
    kind,
    args: Object.freeze([...args])
  };
  return Object.freeze(view);
};
var runPolicyHook = (label, timeoutMs, invoke) => {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer;
    const finish = (callback) => {
      if (settled) {
        return;
      }
      settled = true;
      if (timer !== void 0) {
        clearTimeout(timer);
      }
      callback();
    };
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        finish(() => reject(new QrpcError({
          code: QrpcErrorCode.TIMEOUT,
          message: `Policy ${label} timed out.`,
          origin: "remote"
        })));
      }, timeoutMs);
    }
    let result;
    try {
      result = invoke();
    } catch (e) {
      finish(() => reject(e));
      return;
    }
    Promise.resolve(result).then(
      (value) => finish(() => resolve(value)),
      (error) => finish(() => reject(error))
    );
  });
};

// src/tasks.ts
var QRPC_TASK_SERVICE = "__qrpc_task";
var QrpcTaskUnknownError = class extends QrpcError {
  constructor(message = "Task outcome is unknown.") {
    super({
      code: QrpcErrorCode.TASK_STATE_UNKNOWN,
      message,
      origin: "remote"
    });
    this.name = "QrpcTaskUnknownError";
  }
};
var SequentialTaskIdGenerator = class {
  next() {
    return `task_${getUniqueID()}`;
  }
};
var encodeTuple = (parts) => {
  return parts.map((part) => `${part.length}:${part}`).join("|");
};
var resultDeadlineOf = (record) => {
  return record.resultExpiresAt ?? record.expiresAt;
};
var idempotencyDeadlineOf = (record) => {
  return record.idempotencyExpiresAt ?? record.expiresAt;
};
var estimateTaskResultBytes = (value, seen, depth = 0) => {
  if (value === void 0) {
    return 4;
  }
  if (value === null) {
    return 4;
  }
  const type = typeof value;
  if (type === "string") {
    if (typeof TextEncoder !== "undefined") {
      return new TextEncoder().encode(value).length;
    }
    return value.length * 2;
  }
  if (type === "number") {
    return 8;
  }
  if (type === "boolean") {
    return 5;
  }
  if (type === "bigint") {
    return value.toString().length + 2;
  }
  if (type !== "object") {
    return 8;
  }
  if (typeof ArrayBuffer !== "undefined" && value instanceof ArrayBuffer) {
    return value.byteLength;
  }
  if (typeof ArrayBuffer !== "undefined" && ArrayBuffer.isView(value)) {
    return value.byteLength;
  }
  if (typeof Blob !== "undefined" && value instanceof Blob) {
    return value.size;
  }
  if (depth > 20) {
    return 32;
  }
  const active = seen ?? /* @__PURE__ */ new WeakSet();
  if (active.has(value)) {
    return 8;
  }
  active.add(value);
  try {
    if (Array.isArray(value)) {
      let total2 = 2;
      for (const item of value) {
        total2 += estimateTaskResultBytes(item, active, depth + 1) + 1;
      }
      return total2;
    }
    if (value instanceof Map) {
      let total2 = 2;
      for (const [key, item] of value.entries()) {
        total2 += estimateTaskResultBytes(key, active, depth + 1) + estimateTaskResultBytes(item, active, depth + 1) + 2;
      }
      return total2;
    }
    if (value instanceof Set) {
      let total2 = 2;
      for (const item of value.values()) {
        total2 += estimateTaskResultBytes(item, active, depth + 1) + 1;
      }
      return total2;
    }
    let total = 2;
    for (const key of Object.keys(value)) {
      total += key.length + estimateTaskResultBytes(value[key], active, depth + 1) + 3;
    }
    return total;
  } finally {
    active.delete(value);
  }
};
var hasScopedStoreMethods = (value) => {
  return !!value && typeof value.begin === "function" && typeof value.get === "function" && typeof value.update === "function" && typeof value.findByIdempotency === "function" && typeof value.deleteResult === "function" && typeof value.releaseIdempotency === "function";
};
var InMemoryTaskStore = class {
  constructor(clock = () => Date.now()) {
    this.clock = clock;
    // Phase 1 legacy storage (unscoped), kept for backwards compatibility.
    this.tasks = /* @__PURE__ */ new Map();
    this.idempotency = /* @__PURE__ */ new Map();
    // Phase 2 scoped storage with independent idempotency index and digests.
    this.scopedTasks = /* @__PURE__ */ new Map();
    this.scopedIdempotency = /* @__PURE__ */ new Map();
  }
  begin(recordOrScope, maybeRecord, digest) {
    if (typeof recordOrScope !== "string") {
      const record = recordOrScope;
      if (this.tasks.has(record.taskId)) {
        return { created: false, record: this.tasks.get(record.taskId) };
      }
      if (record.idempotencyKey) {
        const existingId = this.idempotency.get(record.idempotencyKey);
        if (existingId && this.tasks.has(existingId)) {
          return { created: false, record: this.tasks.get(existingId) };
        }
      }
      this.tasks.set(record.taskId, record);
      if (record.idempotencyKey) {
        this.idempotency.set(record.idempotencyKey, record.taskId);
      }
      return { created: true, record };
    }
    const scope = recordOrScope;
    const input = maybeRecord;
    let scopeTasks = this.scopedTasks.get(scope);
    if (scopeTasks?.has(input.taskId)) {
      const existing = scopeTasks.get(input.taskId);
      return { status: "existing", record: existing, digest: existing.digest };
    }
    if (input.idempotencyKey !== void 0) {
      const key = encodeTuple([scope, input.service, input.method, input.idempotencyKey]);
      const existingEntry = this.scopedIdempotency.get(key);
      const existing = existingEntry ? this.scopedTasks.get(existingEntry.scope)?.get(existingEntry.taskId) : void 0;
      if (existing) {
        const idemDeadline = idempotencyDeadlineOf(existing);
        if (idemDeadline !== void 0 && idemDeadline <= this.clock()) {
          this.scopedIdempotency.delete(key);
        } else {
          return { status: "existing", record: existing, digest: existing.digest };
        }
      } else if (existingEntry) {
        this.scopedIdempotency.delete(key);
      }
    }
    if (!scopeTasks) {
      scopeTasks = /* @__PURE__ */ new Map();
      this.scopedTasks.set(scope, scopeTasks);
    }
    const stored = {
      ...input,
      version: input.version ?? 1,
      digest: digest ?? input.digest
    };
    scopeTasks.set(stored.taskId, stored);
    if (stored.idempotencyKey !== void 0) {
      const key = encodeTuple([scope, stored.service, stored.method, stored.idempotencyKey]);
      this.scopedIdempotency.set(key, { scope, taskId: stored.taskId });
    }
    return { status: "created", record: stored, digest: stored.digest };
  }
  get(scopeOrTaskId, maybeTaskId) {
    if (maybeTaskId === void 0) {
      return this.tasks.get(scopeOrTaskId);
    }
    return this.scopedTasks.get(scopeOrTaskId)?.get(maybeTaskId);
  }
  update(scopeOrTaskId, taskIdOrPatch, maybeCondition, maybePatch) {
    if (typeof taskIdOrPatch !== "string") {
      const record2 = this.tasks.get(scopeOrTaskId);
      if (!record2) {
        return;
      }
      Object.assign(record2, taskIdOrPatch, { updatedAt: this.clock() });
      return;
    }
    const scope = scopeOrTaskId;
    const taskId = taskIdOrPatch;
    const condition = maybeCondition ?? {};
    const patch = maybePatch ?? {};
    const record = this.scopedTasks.get(scope)?.get(taskId);
    if (!record) {
      return void 0;
    }
    if (condition.expectedVersion !== void 0 && record.version !== condition.expectedVersion) {
      return void 0;
    }
    if (condition.expectedStatuses && !condition.expectedStatuses.includes(record.status)) {
      return void 0;
    }
    const nextVersion = (record.version ?? 0) + 1;
    Object.assign(record, patch, { updatedAt: this.clock(), version: nextVersion });
    return record;
  }
  delete(taskId) {
    const record = this.tasks.get(taskId);
    this.tasks.delete(taskId);
    if (record?.idempotencyKey) {
      this.idempotency.delete(record.idempotencyKey);
    }
  }
  findByIdempotencyKey(key) {
    const taskId = this.idempotency.get(key);
    if (!taskId) {
      return void 0;
    }
    const record = this.tasks.get(taskId);
    if (!record) {
      this.idempotency.delete(key);
      return void 0;
    }
    const idemDeadline = idempotencyDeadlineOf(record);
    if (idemDeadline !== void 0 && idemDeadline <= this.clock()) {
      this.idempotency.delete(key);
      return void 0;
    }
    return record;
  }
  findByIdempotency(scope, service, method, idempotencyKey) {
    const key = encodeTuple([scope, service, method, idempotencyKey]);
    const entry = this.scopedIdempotency.get(key);
    if (!entry) {
      return void 0;
    }
    const record = this.scopedTasks.get(entry.scope)?.get(entry.taskId);
    if (!record) {
      this.scopedIdempotency.delete(key);
      return void 0;
    }
    const idemDeadline = idempotencyDeadlineOf(record);
    if (idemDeadline !== void 0 && idemDeadline <= this.clock()) {
      this.scopedIdempotency.delete(key);
      return void 0;
    }
    return { record, digest: record.digest };
  }
  findByIdempotencyByKey(scope, idempotencyKey) {
    const matches = [];
    const scopeTasks = this.scopedTasks.get(scope);
    if (!scopeTasks) {
      return matches;
    }
    const now = this.clock();
    for (const record of scopeTasks.values()) {
      if (record.idempotencyKey !== idempotencyKey) {
        continue;
      }
      const idemDeadline = idempotencyDeadlineOf(record);
      if (idemDeadline !== void 0 && idemDeadline <= now) {
        continue;
      }
      matches.push({ record, digest: record.digest });
    }
    return matches;
  }
  deleteResult(scope, taskId) {
    const record = this.scopedTasks.get(scope)?.get(taskId);
    if (!record) {
      return;
    }
    if (record.result !== void 0 || record.error !== void 0) {
      delete record.result;
      delete record.error;
      record.updatedAt = this.clock();
      record.version = (record.version ?? 0) + 1;
    }
  }
  releaseIdempotency(scope, service, method, idempotencyKey) {
    const key = encodeTuple([scope, service, method, idempotencyKey]);
    this.scopedIdempotency.delete(key);
  }
  stats() {
    const now = this.clock();
    let records = 0;
    let resultBytes = 0;
    for (const scopeTasks of this.scopedTasks.values()) {
      for (const record of scopeTasks.values()) {
        const resultDeadline = resultDeadlineOf(record);
        const idemDeadline = idempotencyDeadlineOf(record);
        const resultExpired = resultDeadline !== void 0 && resultDeadline <= now;
        const idempotencyExpired = idemDeadline !== void 0 && idemDeadline <= now;
        if (!(resultExpired && idempotencyExpired)) {
          records++;
        }
        if (!resultExpired) {
          if (record.result !== void 0) {
            resultBytes += estimateTaskResultBytes(record.result);
          } else if (record.error !== void 0) {
            resultBytes += estimateTaskResultBytes(record.error);
          }
        }
      }
    }
    return { records, resultBytes };
  }
  purgeExpired(now = this.clock()) {
    for (const record of this.tasks.values()) {
      const resultDeadline = resultDeadlineOf(record);
      if (resultDeadline !== void 0 && resultDeadline <= now) {
        if (record.result !== void 0 || record.error !== void 0) {
          delete record.result;
          delete record.error;
          record.updatedAt = now;
          record.version = (record.version ?? 0) + 1;
        }
      }
      const idemDeadline = idempotencyDeadlineOf(record);
      if (idemDeadline !== void 0 && idemDeadline <= now && record.idempotencyKey !== void 0) {
        if (this.idempotency.get(record.idempotencyKey) === record.taskId) {
          this.idempotency.delete(record.idempotencyKey);
        }
      }
    }
    for (const [scope, scopeTasks] of this.scopedTasks) {
      for (const record of scopeTasks.values()) {
        const resultDeadline = record.resultExpiresAt ?? record.expiresAt;
        if (resultDeadline !== void 0 && resultDeadline <= now) {
          this.deleteResult(scope, record.taskId);
        }
        const idemDeadline = record.idempotencyExpiresAt ?? record.expiresAt;
        if (idemDeadline !== void 0 && idemDeadline <= now && record.idempotencyKey !== void 0) {
          const key = encodeTuple([scope, record.service, record.method, record.idempotencyKey]);
          const entry = this.scopedIdempotency.get(key);
          if (entry && entry.scope === scope && entry.taskId === record.taskId) {
            this.scopedIdempotency.delete(key);
          }
        }
      }
    }
    for (const [key, entry] of this.scopedIdempotency) {
      const record = this.scopedTasks.get(entry.scope)?.get(entry.taskId);
      if (!record) {
        this.scopedIdempotency.delete(key);
      }
    }
  }
};
var isTerminal = (status) => {
  return status === "succeeded" || status === "failed" || status === "cancelled" || status === "unknown" || status === "expired";
};
var isExplicitTerminal = (status) => {
  return status === "succeeded" || status === "failed" || status === "cancelled";
};
var classifyExecutorResponse = (response) => {
  if (!response.isErr) {
    return "succeeded";
  }
  if (response.error?.code === QrpcErrorCode.CANCELLED) {
    return "cancelled";
  }
  if (response.error?.code === QrpcErrorCode.TASK_STATE_UNKNOWN) {
    return "unknown";
  }
  return "failed";
};
var cancelledError = () => ({
  code: QrpcErrorCode.CANCELLED,
  message: "Task cancelled.",
  origin: "remote"
});
var unknownStateError = (taskId) => new QrpcError({
  code: QrpcErrorCode.TASK_STATE_UNKNOWN,
  message: `Task '${taskId}' state is unknown and requires reconciliation.`,
  origin: "remote"
});
var delay = (ms) => new Promise((resolve) => {
  setTimeout(resolve, ms);
});
var taskNotFound = (taskId) => new QrpcError({
  code: QrpcErrorCode.TASK_NOT_FOUND,
  message: `Task '${taskId}' not found.`,
  origin: "remote"
});
var taskExpired = (taskId) => new QrpcError({
  code: QrpcErrorCode.TASK_EXPIRED,
  message: `Task '${taskId}' expired.`,
  origin: "remote"
});
var idempotencyConflict = () => new QrpcError({
  code: QrpcErrorCode.IDEMPOTENCY_CONFLICT,
  message: "Idempotency key conflicts with an existing task.",
  origin: "remote"
});
var sanitizeTaskPolicyError = (e, fallbackMessage) => {
  if (e instanceof QrpcError) {
    return new QrpcError({
      code: e.code,
      message: e.message,
      origin: "remote"
    });
  }
  return new QrpcError({
    code: QrpcErrorCode.INTERNAL_ERROR,
    message: fallbackMessage,
    origin: "remote"
  });
};
var runtimeFromCall = (call) => {
  const runtime = getCallPolicyRuntime(call);
  if (!runtime?.taskPolicy) {
    return void 0;
  }
  return {
    taskPolicy: runtime.taskPolicy,
    timeoutMs: runtime.timeoutMs ?? DEFAULT_POLICY_TIMEOUT_MS
  };
};
var currentTaskRuntime = () => {
  const call = getRpcCallContext();
  if (!call) {
    return void 0;
  }
  const runtime = runtimeFromCall(call);
  if (!runtime) {
    return void 0;
  }
  return { ...runtime, call };
};
var policyCallView = (call) => buildPolicyCall(
  call,
  call.context,
  call.kind ?? "call",
  call.args ?? []
);
var runTaskPolicy = async (runtime, label, fallbackMessage, invoke) => {
  try {
    return await runPolicyHook(label, runtime.timeoutMs, invoke);
  } catch (e) {
    throw sanitizeTaskPolicyError(e, fallbackMessage);
  }
};
var resolveTaskScopeForCall = async (call, runtime) => {
  const view = policyCallView(call);
  const scope = await runTaskPolicy(
    runtime,
    "getTaskScope",
    "Task scope resolution failed.",
    () => runtime.taskPolicy.getTaskScope(view)
  );
  if (typeof scope !== "string" || scope.trim().length === 0) {
    throw new QrpcError({
      code: QrpcErrorCode.UNAUTHORIZED,
      message: "Task scope is required.",
      origin: "remote"
    });
  }
  return scope;
};
var resolveTaskResourceIdForCall = async (call, runtime) => {
  if (!runtime.taskPolicy.getTaskResourceId) {
    return void 0;
  }
  const view = policyCallView(call);
  const resourceId = await runTaskPolicy(
    runtime,
    "getTaskResourceId",
    "Task resource resolution failed.",
    () => runtime.taskPolicy.getTaskResourceId(view)
  );
  if (resourceId !== void 0 && typeof resourceId !== "string") {
    throw new QrpcError({
      code: QrpcErrorCode.INTERNAL_ERROR,
      message: "Task resource resolution failed.",
      origin: "remote"
    });
  }
  return resourceId;
};
var taskRefFromRecord = (record, scope) => ({
  taskId: record.taskId,
  service: record.service,
  method: record.method,
  status: record.status,
  scope,
  ...record.resourceId !== void 0 ? { resourceId: record.resourceId } : {}
});
var authorizeTaskForCall = async (call, runtime, action, task) => {
  const view = policyCallView(call);
  await runTaskPolicy(
    runtime,
    "authorizeTask",
    "Task authorization failed.",
    () => runtime.taskPolicy.authorizeTask(view, action, task)
  );
};
var toTaskView = (record) => {
  const view = {
    taskId: record.taskId,
    service: record.service,
    method: record.method,
    status: record.status,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt
  };
  if (record.expiresAt !== void 0) {
    view.expiresAt = record.expiresAt;
  }
  if (record.resultExpiresAt !== void 0) {
    view.resultExpiresAt = record.resultExpiresAt;
  }
  if (record.idempotencyExpiresAt !== void 0) {
    view.idempotencyExpiresAt = record.idempotencyExpiresAt;
  }
  if (record.cancelRequestedAt !== void 0) {
    view.cancelRequestedAt = record.cancelRequestedAt;
  }
  if (record.cancelledAt !== void 0) {
    view.cancelledAt = record.cancelledAt;
  }
  if (record.resourceId !== void 0) {
    view.resourceId = record.resourceId;
  }
  if (record.result !== void 0) {
    view.result = record.result;
  }
  if (record.error !== void 0) {
    view.error = record.error;
  }
  return view;
};
var QrpcTaskRegistry = class {
  constructor(options = {}) {
    this.pendingTaskCreates = 0;
    this.pendingResultBytes = 0;
    this.activeWaiters = 0;
    this.inflight = /* @__PURE__ */ new Map();
    this.clock = options.clock ?? (() => Date.now());
    const defaultStore = new InMemoryTaskStore(this.clock);
    this.store = options.store ?? defaultStore;
    this.scopedStore = options.scopedStore ?? (hasScopedStoreMethods(this.store) ? this.store : void 0);
    this.idGenerator = options.idGenerator ?? new SequentialTaskIdGenerator();
    const legacyTtl = options.taskTtlMs ?? 5 * 60 * 1e3;
    const resultRetentionMs = options.resultRetentionMs ?? legacyTtl;
    const idempotencyRetentionMs = options.idempotencyRetentionMs ?? legacyTtl;
    const executionTimeoutMs = options.executionTimeoutMs ?? 0;
    for (const [name, value] of [
      ["taskTtlMs", legacyTtl],
      ["resultRetentionMs", resultRetentionMs],
      ["idempotencyRetentionMs", idempotencyRetentionMs],
      ["executionTimeoutMs", executionTimeoutMs]
    ]) {
      if (!Number.isFinite(value) || value < 0) {
        throw new Error(`${name} must be a non-negative finite number.`);
      }
    }
    if (idempotencyRetentionMs < resultRetentionMs) {
      throw new Error("idempotencyRetentionMs must be greater than or equal to resultRetentionMs.");
    }
    this.executionTimeoutMs = executionTimeoutMs;
    this.resultRetentionMs = resultRetentionMs;
    this.idempotencyRetentionMs = idempotencyRetentionMs;
    this.defaultWaitTimeoutMs = options.defaultWaitTimeoutMs ?? 3e4;
    this.pollIntervalMs = options.pollIntervalMs ?? 25;
    this.maxTaskRecords = options.maxTaskRecords ?? 1e4;
    this.maxTotalResultBytes = options.maxTotalResultBytes ?? 50 * 1024 * 1024;
    this.maxSingleResultBytes = options.maxSingleResultBytes ?? 5 * 1024 * 1024;
    this.maxWaiters = options.maxWaiters ?? 1024;
    for (const [name, value] of [
      ["maxTaskRecords", this.maxTaskRecords],
      ["maxTotalResultBytes", this.maxTotalResultBytes],
      ["maxSingleResultBytes", this.maxSingleResultBytes],
      ["maxWaiters", this.maxWaiters]
    ]) {
      if (!Number.isFinite(value) || value < 0) {
        throw new Error(`${name} must be a non-negative finite number.`);
      }
    }
  }
  quotaError(message) {
    return new QrpcError({
      code: QrpcErrorCode.OVERLOADED,
      message,
      origin: "remote"
    });
  }
  now() {
    return this.clock();
  }
  retentionPatch(now) {
    const resultExpiresAt = now + this.resultRetentionMs;
    return {
      resultExpiresAt,
      idempotencyExpiresAt: now + this.idempotencyRetentionMs,
      expiresAt: resultExpiresAt
    };
  }
  get taskStore() {
    return this.store;
  }
  get scopedTaskStore() {
    return this.scopedStore;
  }
  isTaskExpired(record) {
    const deadline = resultDeadlineOf(record);
    return deadline !== void 0 && deadline <= this.now();
  }
  isIdempotencyExpired(record) {
    const deadline = idempotencyDeadlineOf(record);
    return deadline !== void 0 && deadline <= this.now();
  }
  inflightKey(scope, taskId) {
    return scope === void 0 ? taskId : encodeTuple(["scope", scope, taskId]);
  }
  async execute(request, call, executor) {
    const runtime = runtimeFromCall(call);
    if (runtime) {
      return this.executeScoped(request, call, executor, runtime);
    }
    return this.executeLegacy(request, call, executor);
  }
  async executeLegacy(request, call, executor) {
    const now = this.now();
    const idempotencyKey = call.idempotencyKey;
    const owner = call.user?.id;
    let existing;
    if (idempotencyKey && this.store.findByIdempotencyKey) {
      existing = await this.store.findByIdempotencyKey(idempotencyKey);
    } else if (call.taskId) {
      existing = await this.store.get(call.taskId);
    }
    if (existing) {
      call.taskId = existing.taskId;
      const deadline = resultDeadlineOf(existing);
      if (deadline !== void 0 && deadline <= now) {
        return { isErr: true, error: { code: QrpcErrorCode.TASK_EXPIRED, message: `Task '${existing.taskId}' expired.`, origin: "remote" } };
      }
      if (existing.status === "unknown") {
        return { isErr: true, error: unknownStateError(existing.taskId).toInfo() };
      }
      markCallReplayed(call);
      return this.replayOrWait(existing, call);
    }
    const taskId = call.taskId ?? await this.idGenerator.next({
      service: call.service,
      method: call.method,
      idempotencyKey,
      meta: call.meta
    });
    const record = {
      taskId,
      idempotencyKey,
      service: call.service,
      method: call.method,
      status: "queued",
      createdAt: now,
      updatedAt: now,
      meta: call.meta,
      owner
    };
    const begun = await this.store.begin(record);
    if (!begun.created) {
      call.taskId = begun.record.taskId;
      const deadline = resultDeadlineOf(begun.record);
      if (deadline !== void 0 && deadline <= now) {
        return { isErr: true, error: { code: QrpcErrorCode.TASK_EXPIRED, message: `Task '${begun.record.taskId}' expired.`, origin: "remote" } };
      }
      if (begun.record.status === "unknown") {
        return { isErr: true, error: unknownStateError(begun.record.taskId).toInfo() };
      }
      markCallReplayed(call);
      return this.replayOrWait(begun.record, call);
    }
    call.taskId = record.taskId;
    const controller = new AbortController();
    const entry = {
      controller,
      managedCancel: false
    };
    this.inflight.set(record.taskId, entry);
    const externalSignal = call.signal;
    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort();
      } else {
        externalSignal.addEventListener("abort", () => controller.abort());
      }
    }
    call.signal = controller.signal;
    let timeoutTimer;
    if (this.executionTimeoutMs > 0) {
      timeoutTimer = setTimeout(() => {
        entry.timeoutRequested = true;
        if (!controller.signal.aborted) {
          controller.abort();
        }
      }, this.executionTimeoutMs);
    }
    try {
      await this.store.update(record.taskId, { status: "running" });
      const response = await executor();
      if (entry.managedCancel || entry.timeoutRequested) {
        const finalStatus = classifyExecutorResponse(response);
        if (finalStatus === "succeeded") {
          const bytes = estimateTaskResultBytes(response.remoteReturned);
          if (this.maxSingleResultBytes > 0 && bytes > this.maxSingleResultBytes) {
            const error = {
              code: QrpcErrorCode.OVERLOADED,
              message: "Task result exceeds single-result size limit.",
              origin: "remote"
            };
            await this.finish(record.taskId, "failed", { error });
            return { isErr: true, error };
          }
          await this.finish(record.taskId, "succeeded", { result: response.remoteReturned });
        } else if (finalStatus === "cancelled") {
          await this.finish(record.taskId, "cancelled", { error: response.error ?? cancelledError() });
        } else if (finalStatus === "unknown") {
          await this.store.update(record.taskId, { status: "unknown", error: response.error });
        } else {
          await this.finish(record.taskId, "failed", { error: response.error });
        }
        return response;
      }
      if (controller.signal.aborted) {
        const error = cancelledError();
        await this.finish(record.taskId, "cancelled", { error });
        return { isErr: true, error };
      }
      if (response.isErr) {
        await this.finish(record.taskId, "failed", { error: response.error });
      } else {
        const bytes = estimateTaskResultBytes(response.remoteReturned);
        if (this.maxSingleResultBytes > 0 && bytes > this.maxSingleResultBytes) {
          const error = {
            code: QrpcErrorCode.OVERLOADED,
            message: "Task result exceeds single-result size limit.",
            origin: "remote"
          };
          await this.finish(record.taskId, "failed", { error });
          return { isErr: true, error };
        }
        await this.finish(record.taskId, "succeeded", { result: response.remoteReturned });
      }
      return response;
    } catch (e) {
      const error = e instanceof QrpcError ? e.toInfo() : {
        code: QrpcErrorCode.INTERNAL_ERROR,
        message: e?.message ?? "Task failed.",
        origin: "remote"
      };
      if (entry.managedCancel || entry.timeoutRequested) {
        const finalStatus = error.code === QrpcErrorCode.CANCELLED ? "cancelled" : error.code === QrpcErrorCode.TASK_STATE_UNKNOWN ? "unknown" : "failed";
        if (finalStatus === "unknown") {
          await this.store.update(record.taskId, { status: "unknown", error });
        } else {
          await this.finish(record.taskId, finalStatus, { error });
        }
      } else {
        await this.finish(record.taskId, "failed", { error });
      }
      return { isErr: true, error };
    } finally {
      if (timeoutTimer !== void 0) {
        clearTimeout(timeoutTimer);
      }
      this.inflight.delete(record.taskId);
      if (this.store.purgeExpired) {
        await this.store.purgeExpired();
      }
    }
  }
  async executeScoped(request, call, executor, runtime) {
    const scoped = this.scopedStore;
    if (!scoped) {
      throw new QrpcError({
        code: QrpcErrorCode.INTERNAL_ERROR,
        message: "Scoped task store is required in protected mode.",
        origin: "remote"
      });
    }
    const now = this.now();
    const idempotencyKey = call.idempotencyKey;
    const scope = await resolveTaskScopeForCall(call, runtime);
    const digest = await computeTaskDigest(call.args ?? request.args ?? []);
    const callService = call.service;
    const callMethod = call.method;
    const clientTaskId = call.taskId;
    let keyBundle;
    let taskRecord;
    if (idempotencyKey !== void 0) {
      keyBundle = await scoped.findByIdempotency(scope, callService, callMethod, idempotencyKey);
      if (keyBundle && this.isIdempotencyExpired(keyBundle.record)) {
        await scoped.releaseIdempotency(scope, callService, callMethod, idempotencyKey);
        keyBundle = void 0;
      }
    }
    if (clientTaskId !== void 0) {
      taskRecord = await scoped.get(scope, clientTaskId);
    }
    let candidate;
    let conflictAfterAuth = false;
    if (idempotencyKey !== void 0 && clientTaskId !== void 0) {
      if (keyBundle && taskRecord) {
        candidate = { record: keyBundle.record, digest: keyBundle.digest ?? keyBundle.record.digest };
        conflictAfterAuth = keyBundle.record.taskId !== taskRecord.taskId;
      } else if (keyBundle) {
        candidate = { record: keyBundle.record, digest: keyBundle.digest ?? keyBundle.record.digest };
        conflictAfterAuth = keyBundle.record.taskId !== clientTaskId;
      } else if (taskRecord) {
        candidate = { record: taskRecord, digest: taskRecord.digest };
        conflictAfterAuth = taskRecord.idempotencyKey !== idempotencyKey;
      } else {
        throw taskNotFound(clientTaskId);
      }
    } else if (idempotencyKey !== void 0) {
      if (keyBundle) {
        candidate = { record: keyBundle.record, digest: keyBundle.digest ?? keyBundle.record.digest };
      }
    } else if (clientTaskId !== void 0) {
      if (!taskRecord) {
        throw taskNotFound(clientTaskId);
      }
      candidate = { record: taskRecord, digest: taskRecord.digest };
    }
    if (candidate) {
      const record2 = candidate.record;
      await authorizeTaskForCall(call, runtime, "replay", taskRefFromRecord(record2, scope));
      if (conflictAfterAuth) {
        throw idempotencyConflict();
      }
      if (record2.service !== callService || record2.method !== callMethod) {
        throw idempotencyConflict();
      }
      if (clientTaskId !== void 0 && record2.taskId !== clientTaskId) {
        throw idempotencyConflict();
      }
      if (!taskDigestsEqual(candidate.digest ?? record2.digest, digest)) {
        throw idempotencyConflict();
      }
      call.taskId = record2.taskId;
      if (this.isTaskExpired(record2)) {
        throw taskExpired(record2.taskId);
      }
      if (record2.status === "unknown") {
        throw unknownStateError(record2.taskId);
      }
      markCallReplayed(call);
      return this.replayOrWaitScoped(scope, record2, call, runtime);
    }
    if (clientTaskId !== void 0) {
      throw taskNotFound(clientTaskId);
    }
    const taskId = await this.idGenerator.next({
      service: callService,
      method: callMethod,
      idempotencyKey,
      meta: call.meta
    });
    const resourceId = await resolveTaskResourceIdForCall(call, runtime);
    const record = {
      taskId,
      idempotencyKey,
      service: callService,
      method: callMethod,
      status: "queued",
      createdAt: now,
      updatedAt: now,
      owner: call.user?.id,
      resourceId,
      digest
    };
    await authorizeTaskForCall(call, runtime, "create", taskRefFromRecord(record, scope));
    const taskStats = scoped.stats?.();
    if (this.maxTaskRecords > 0 && (taskStats?.records ?? 0) + this.pendingTaskCreates >= this.maxTaskRecords) {
      throw this.quotaError("Task capacity exceeded.");
    }
    this.pendingTaskCreates++;
    let begun;
    try {
      begun = await scoped.begin(scope, record, digest);
      if (begun.status !== "created" && begun.record && idempotencyKey !== void 0 && this.isIdempotencyExpired(begun.record)) {
        await scoped.releaseIdempotency(scope, callService, callMethod, idempotencyKey);
        begun = await scoped.begin(scope, record, digest);
      }
    } finally {
      this.pendingTaskCreates--;
    }
    if (begun.status !== "created") {
      const existing = begun.record;
      if (!existing) {
        throw idempotencyConflict();
      }
      await authorizeTaskForCall(call, runtime, "replay", taskRefFromRecord(existing, scope));
      if (begun.status === "conflict" || existing.service !== callService || existing.method !== callMethod || !taskDigestsEqual(begun.digest ?? existing.digest, digest)) {
        throw idempotencyConflict();
      }
      call.taskId = existing.taskId;
      if (this.isTaskExpired(existing)) {
        throw taskExpired(existing.taskId);
      }
      if (existing.status === "unknown") {
        throw unknownStateError(existing.taskId);
      }
      markCallReplayed(call);
      return this.replayOrWaitScoped(scope, existing, call, runtime);
    }
    const created = begun.record ?? record;
    call.taskId = created.taskId;
    const controller = new AbortController();
    const key = this.inflightKey(scope, created.taskId);
    const entry = { controller };
    this.inflight.set(key, entry);
    call.signal = controller.signal;
    let timeoutTimer;
    if (this.executionTimeoutMs > 0) {
      timeoutTimer = setTimeout(() => {
        entry.timeoutRequested = true;
        if (!controller.signal.aborted) {
          controller.abort();
        }
      }, this.executionTimeoutMs);
    }
    let current = created;
    try {
      const running = await scoped.update(
        scope,
        created.taskId,
        { expectedVersion: current.version, expectedStatuses: ["queued"] },
        { status: "running" }
      );
      if (!running) {
        const latest = await scoped.get(scope, created.taskId);
        if (latest?.status === "cancelled") {
          return { isErr: true, error: latest.error ?? cancelledError() };
        }
        if (latest?.status === "unknown") {
          return { isErr: true, error: latest.error ?? { code: QrpcErrorCode.TASK_STATE_UNKNOWN, message: "Task outcome is unknown.", origin: "remote" } };
        }
        if (latest) {
          current = latest;
        }
      } else {
        current = running;
      }
      const response = await executor();
      const finalStatus = classifyExecutorResponse(response);
      if (finalStatus === "succeeded") {
        const resultBytes = estimateTaskResultBytes(response.remoteReturned);
        const resultStats = scoped.stats?.();
        const withinSingle = this.maxSingleResultBytes === 0 || resultBytes <= this.maxSingleResultBytes;
        const withinTotal = this.maxTotalResultBytes === 0 || (resultStats?.resultBytes ?? 0) + this.pendingResultBytes + resultBytes <= this.maxTotalResultBytes;
        if (!withinSingle || !withinTotal) {
          const error = {
            code: QrpcErrorCode.OVERLOADED,
            message: !withinSingle ? "Task result exceeds single-result size limit." : "Task result exceeds total-result size limit.",
            origin: "remote"
          };
          await this.finalizeScoped(scope, created.taskId, "failed", { error });
          return { isErr: true, error };
        }
        this.pendingResultBytes += resultBytes;
        try {
          await this.finalizeScoped(scope, created.taskId, "succeeded", { result: response.remoteReturned });
        } finally {
          this.pendingResultBytes -= resultBytes;
        }
      } else if (finalStatus === "cancelled") {
        await this.finalizeScoped(scope, created.taskId, "cancelled", { error: response.error ?? cancelledError() });
      } else if (finalStatus === "unknown") {
        await this.finalizeScoped(scope, created.taskId, "unknown", { error: response.error });
        return { isErr: true, error: response.error ?? { code: QrpcErrorCode.TASK_STATE_UNKNOWN, message: "Task outcome is unknown.", origin: "remote" } };
      } else {
        await this.finalizeScoped(scope, created.taskId, "failed", { error: response.error });
      }
      return response;
    } catch (e) {
      const error = e instanceof QrpcError ? e.toInfo() : {
        code: QrpcErrorCode.INTERNAL_ERROR,
        message: e?.message ?? "Task failed.",
        origin: "remote"
      };
      const finalStatus = error.code === QrpcErrorCode.CANCELLED ? "cancelled" : error.code === QrpcErrorCode.TASK_STATE_UNKNOWN ? "unknown" : "failed";
      await this.finalizeScoped(scope, created.taskId, finalStatus, { error });
      return { isErr: true, error };
    } finally {
      if (timeoutTimer !== void 0) {
        clearTimeout(timeoutTimer);
      }
      this.inflight.delete(key);
      if (scoped.purgeExpired) {
        await scoped.purgeExpired(this.now());
      }
    }
  }
  async replayOrWait(record, call) {
    if (record.status === "succeeded") {
      return { isErr: false, remoteReturned: record.result };
    }
    if (record.status === "failed") {
      return { isErr: true, error: record.error };
    }
    if (record.status === "unknown") {
      return {
        isErr: true,
        error: record.error ?? {
          code: QrpcErrorCode.TASK_STATE_UNKNOWN,
          message: `Task '${record.taskId}' state is unknown and requires reconciliation.`,
          origin: "remote"
        }
      };
    }
    if (record.status === "cancelled" || record.status === "expired") {
      return {
        isErr: true,
        error: record.error ?? {
          code: record.status === "expired" ? QrpcErrorCode.TASK_EXPIRED : QrpcErrorCode.CANCELLED,
          message: `Task ${record.status}.`,
          origin: "remote"
        }
      };
    }
    const waited = await this.wait(record.taskId, this.waitTimeout(call));
    return waited.status === "succeeded" ? { isErr: false, remoteReturned: waited.result } : {
      isErr: true,
      error: waited.error ?? {
        code: QrpcErrorCode.INTERNAL_ERROR,
        message: `Task ${waited.status}.`,
        origin: "remote"
      }
    };
  }
  async replayOrWaitScoped(scope, record, call, runtime) {
    const toTerminalResponse = async (resultRecord) => {
      await authorizeTaskForCall(call, runtime, "readResult", taskRefFromRecord(resultRecord, scope));
      if (resultRecord.status === "succeeded") {
        return { isErr: false, remoteReturned: resultRecord.result };
      }
      if (resultRecord.status === "failed") {
        return { isErr: true, error: resultRecord.error };
      }
      if (resultRecord.status === "unknown") {
        return {
          isErr: true,
          error: resultRecord.error ?? {
            code: QrpcErrorCode.TASK_STATE_UNKNOWN,
            message: `Task '${resultRecord.taskId}' state is unknown and requires reconciliation.`,
            origin: "remote"
          }
        };
      }
      if (resultRecord.status === "cancelled" || resultRecord.status === "expired") {
        return {
          isErr: true,
          error: resultRecord.error ?? {
            code: resultRecord.status === "expired" ? QrpcErrorCode.TASK_EXPIRED : QrpcErrorCode.CANCELLED,
            message: `Task ${resultRecord.status}.`,
            origin: "remote"
          }
        };
      }
      return {
        isErr: true,
        error: resultRecord.error ?? {
          code: QrpcErrorCode.INTERNAL_ERROR,
          message: `Task ${resultRecord.status}.`,
          origin: "remote"
        }
      };
    };
    if (isTerminal(record.status)) {
      return toTerminalResponse(record);
    }
    const waited = await this.waitScoped(scope, record.taskId, this.waitTimeout(call), call.signal);
    if (this.isTaskExpired(waited)) {
      await authorizeTaskForCall(call, runtime, "readResult", taskRefFromRecord(waited, scope));
      throw taskExpired(waited.taskId);
    }
    return toTerminalResponse(waited);
  }
  waitTimeout(call) {
    if (call.deadline !== void 0) {
      return Math.max(1, call.deadline - this.now());
    }
    return this.defaultWaitTimeoutMs;
  }
  async finish(taskId, status, patch) {
    const now = this.now();
    const extra = {};
    if (status === "cancelled") {
      extra.cancelledAt = now;
    }
    await this.store.update(taskId, {
      status,
      ...this.retentionPatch(now),
      ...extra,
      ...patch
    });
  }
  async finalizeScoped(scope, taskId, status, patch) {
    const scoped = this.scopedStore;
    const latest = await scoped.get(scope, taskId);
    if (!latest) {
      return void 0;
    }
    const now = this.now();
    const updatePatch = {
      status,
      ...patch
    };
    if (isExplicitTerminal(status)) {
      Object.assign(updatePatch, this.retentionPatch(now));
      if (status === "cancelled") {
        updatePatch.cancelledAt = now;
      }
    } else if (status === "unknown") {
      updatePatch.resultExpiresAt = void 0;
      updatePatch.idempotencyExpiresAt = void 0;
      updatePatch.expiresAt = void 0;
    }
    return scoped.update(
      scope,
      taskId,
      { expectedVersion: latest.version, expectedStatuses: ["queued", "running", "cancelling"] },
      updatePatch
    );
  }
  async get(taskId, owner) {
    const record = await this.store.get(taskId);
    if (!record) {
      return void 0;
    }
    this.checkOwner(record, owner);
    const deadline = resultDeadlineOf(record);
    if (deadline !== void 0 && deadline <= this.now()) {
      return { ...record, status: "expired" };
    }
    return record;
  }
  async getByIdempotencyKey(key, owner) {
    if (!this.store.findByIdempotencyKey) {
      return void 0;
    }
    const record = await this.store.findByIdempotencyKey(key);
    if (!record) {
      return void 0;
    }
    this.checkOwner(record, owner);
    const deadline = resultDeadlineOf(record);
    if (deadline !== void 0 && deadline <= this.now()) {
      return { ...record, status: "expired" };
    }
    return record;
  }
  async getScoped(scope, taskId) {
    if (!this.scopedStore) {
      throw new QrpcError({
        code: QrpcErrorCode.INTERNAL_ERROR,
        message: "Scoped task store is required in protected mode.",
        origin: "remote"
      });
    }
    return this.scopedStore.get(scope, taskId);
  }
  async getByIdempotencyKeyScoped(scope, service, method, idempotencyKey) {
    if (!this.scopedStore) {
      throw new QrpcError({
        code: QrpcErrorCode.INTERNAL_ERROR,
        message: "Scoped task store is required in protected mode.",
        origin: "remote"
      });
    }
    const match = await this.scopedStore.findByIdempotency(scope, service, method, idempotencyKey);
    return match?.record;
  }
  async findByIdempotencyKeyScoped(scope, idempotencyKey) {
    if (!this.scopedStore) {
      throw new QrpcError({
        code: QrpcErrorCode.INTERNAL_ERROR,
        message: "Scoped task store is required in protected mode.",
        origin: "remote"
      });
    }
    if (!this.scopedStore.findByIdempotencyByKey) {
      throw new QrpcError({
        code: QrpcErrorCode.INVALID_REQUEST,
        message: "Task lookup requires service, method and idempotency key.",
        origin: "remote"
      });
    }
    const matches = await this.scopedStore.findByIdempotencyByKey(scope, idempotencyKey);
    return matches.map((match) => match.record);
  }
  async cancel(taskId, owner) {
    const record = await this.get(taskId, owner);
    if (!record) {
      throw taskNotFound(taskId);
    }
    if (isTerminal(record.status)) {
      return record;
    }
    const inflight = this.inflight.get(taskId);
    if (inflight) {
      inflight.controller.abort();
    }
    const error = {
      code: QrpcErrorCode.CANCELLED,
      message: "Task cancelled.",
      origin: "remote"
    };
    await this.finish(taskId, "cancelled", { error });
    return await this.store.get(taskId);
  }
  async requestCancel(taskId, owner) {
    const record = await this.get(taskId, owner);
    if (!record) {
      throw taskNotFound(taskId);
    }
    if (record.status === "unknown" || record.status === "expired") {
      return { accepted: false, taskId, status: record.status };
    }
    if (isTerminal(record.status)) {
      return { accepted: false, taskId, status: record.status };
    }
    if (record.status === "cancelling") {
      return { accepted: true, taskId, status: "cancelling" };
    }
    if (record.status === "queued") {
      const now = this.now();
      await this.store.update(taskId, {
        status: "cancelled",
        error: cancelledError(),
        cancelledAt: now,
        ...this.retentionPatch(now)
      });
      return { accepted: true, taskId, status: "cancelled" };
    }
    if (record.status === "running") {
      const entry = this.inflight.get(taskId);
      if (entry && !entry.cancelRequested) {
        entry.cancelRequested = true;
        entry.managedCancel = true;
        if (!entry.controller.signal.aborted) {
          entry.controller.abort();
        }
      }
      await this.store.update(taskId, {
        status: "cancelling",
        cancelRequestedAt: this.now()
      });
      return { accepted: true, taskId, status: "cancelling" };
    }
    return { accepted: false, taskId, status: record.status };
  }
  async cancelScoped(scope, taskId) {
    const scoped = this.scopedStore;
    if (!scoped) {
      throw new QrpcError({
        code: QrpcErrorCode.INTERNAL_ERROR,
        message: "Scoped task store is required in protected mode.",
        origin: "remote"
      });
    }
    await this.requestCancelScoped(scope, taskId);
    return await scoped.get(scope, taskId);
  }
  async requestCancelScoped(scope, taskId) {
    const scoped = this.scopedStore;
    if (!scoped) {
      throw new QrpcError({
        code: QrpcErrorCode.INTERNAL_ERROR,
        message: "Scoped task store is required in protected mode.",
        origin: "remote"
      });
    }
    while (true) {
      const record = await scoped.get(scope, taskId);
      if (!record) {
        throw taskNotFound(taskId);
      }
      if (record.status === "unknown") {
        return { accepted: false, taskId, status: "unknown" };
      }
      if (isTerminal(record.status)) {
        return { accepted: false, taskId, status: record.status };
      }
      if (record.status === "cancelling") {
        return { accepted: true, taskId, status: "cancelling" };
      }
      if (record.status === "queued") {
        const cancelledNow = this.now();
        const updated = await scoped.update(
          scope,
          taskId,
          { expectedVersion: record.version, expectedStatuses: ["queued"] },
          {
            status: "cancelled",
            error: cancelledError(),
            cancelledAt: cancelledNow,
            ...this.retentionPatch(cancelledNow)
          }
        );
        if (updated) {
          return { accepted: true, taskId, status: "cancelled" };
        }
        continue;
      }
      if (record.status === "running") {
        const updated = await scoped.update(
          scope,
          taskId,
          { expectedVersion: record.version, expectedStatuses: ["running"] },
          {
            status: "cancelling",
            cancelRequestedAt: this.now()
          }
        );
        if (!updated) {
          continue;
        }
        const entry = this.inflight.get(this.inflightKey(scope, taskId));
        if (entry && !entry.cancelRequested) {
          entry.cancelRequested = true;
          if (!entry.controller.signal.aborted) {
            entry.controller.abort();
          }
        }
        return { accepted: true, taskId, status: "cancelling" };
      }
      return { accepted: false, taskId, status: record.status };
    }
  }
  async resolveUnknownScoped(scope, taskId, resolution) {
    const scoped = this.scopedStore;
    if (!scoped) {
      throw new QrpcError({
        code: QrpcErrorCode.INTERNAL_ERROR,
        message: "Scoped task store is required in protected mode.",
        origin: "remote"
      });
    }
    const record = await scoped.get(scope, taskId);
    if (!record) {
      throw taskNotFound(taskId);
    }
    if (record.status !== "unknown") {
      throw new QrpcError({
        code: QrpcErrorCode.INVALID_REQUEST,
        message: "Task is not in unknown state.",
        origin: "remote"
      });
    }
    const patch = resolution.status === "succeeded" ? { result: resolution.result, error: void 0 } : {
      error: resolution.error ?? (resolution.status === "cancelled" ? cancelledError() : { code: QrpcErrorCode.INTERNAL_ERROR, message: "Task failed.", origin: "remote" })
    };
    const updated = await scoped.update(
      scope,
      taskId,
      { expectedVersion: record.version, expectedStatuses: ["unknown"] },
      {
        status: resolution.status,
        ...patch,
        ...this.retentionPatch(this.now())
      }
    );
    if (!updated) {
      throw new QrpcError({
        code: QrpcErrorCode.TASK_IN_PROGRESS,
        message: "Task state changed concurrently.",
        origin: "remote"
      });
    }
    return updated;
  }
  async resolveUnknown(taskId, resolution, owner) {
    const record = await this.get(taskId, owner);
    if (!record) {
      throw taskNotFound(taskId);
    }
    if (record.status !== "unknown") {
      throw new QrpcError({
        code: QrpcErrorCode.INVALID_REQUEST,
        message: "Task is not in unknown state.",
        origin: "remote"
      });
    }
    const patch = resolution.status === "succeeded" ? { result: resolution.result, error: void 0 } : {
      error: resolution.error ?? (resolution.status === "cancelled" ? cancelledError() : { code: QrpcErrorCode.INTERNAL_ERROR, message: "Task failed.", origin: "remote" })
    };
    const now = this.now();
    await this.store.update(taskId, {
      status: resolution.status,
      ...this.retentionPatch(now),
      ...resolution.status === "cancelled" ? { cancelledAt: now } : {},
      ...patch
    });
    return await this.store.get(taskId);
  }
  async wait(taskId, timeoutMs, owner) {
    if (this.maxWaiters > 0 && this.activeWaiters >= this.maxWaiters) {
      throw this.quotaError("Too many task waiters.");
    }
    this.activeWaiters++;
    try {
      const waitMs = timeoutMs ?? this.defaultWaitTimeoutMs;
      const deadline = this.now() + waitMs;
      while (true) {
        const record = await this.store.get(taskId);
        if (!record) {
          throw taskNotFound(taskId);
        }
        this.checkOwner(record, owner);
        const deadlineAt = resultDeadlineOf(record);
        if (deadlineAt !== void 0 && deadlineAt <= this.now()) {
          return { ...record, status: "expired" };
        }
        if (isTerminal(record.status)) {
          return record;
        }
        if (this.now() >= deadline) {
          throw new QrpcError({
            code: QrpcErrorCode.TIMEOUT,
            message: `Task '${taskId}' wait timeout after ${waitMs}ms.`,
            origin: "remote"
          });
        }
        await delay(this.pollIntervalMs);
      }
    } finally {
      this.activeWaiters--;
    }
  }
  async waitScoped(scope, taskId, timeoutMs, signal) {
    const scoped = this.scopedStore;
    if (!scoped) {
      throw new QrpcError({
        code: QrpcErrorCode.INTERNAL_ERROR,
        message: "Scoped task store is required in protected mode.",
        origin: "remote"
      });
    }
    if (this.maxWaiters > 0 && this.activeWaiters >= this.maxWaiters) {
      throw this.quotaError("Too many task waiters.");
    }
    this.activeWaiters++;
    try {
      const waitMs = timeoutMs ?? this.defaultWaitTimeoutMs;
      const deadline = this.now() + waitMs;
      while (true) {
        if (signal?.aborted) {
          throw new QrpcError({
            code: QrpcErrorCode.CANCELLED,
            message: "Wait cancelled.",
            origin: "remote"
          });
        }
        const record = await scoped.get(scope, taskId);
        if (!record) {
          throw taskNotFound(taskId);
        }
        if (this.isTaskExpired(record)) {
          return { ...record, status: "expired" };
        }
        if (isTerminal(record.status)) {
          return record;
        }
        if (this.now() >= deadline) {
          throw new QrpcError({
            code: QrpcErrorCode.TIMEOUT,
            message: `Task '${taskId}' wait timeout after ${waitMs}ms.`,
            origin: "remote"
          });
        }
        await delay(this.pollIntervalMs);
      }
    } finally {
      this.activeWaiters--;
    }
  }
  checkOwner(record, owner) {
    if (record.owner !== void 0 && owner !== void 0 && record.owner !== owner) {
      throw new QrpcError({
        code: QrpcErrorCode.FORBIDDEN,
        message: "Task does not belong to this caller.",
        origin: "remote"
      });
    }
  }
};
var currentTaskOwner = () => {
  const call = getRpcCallContext();
  return call?.user?.id;
};
var QrpcTaskService = class {
  constructor(registry) {
    this.registry = registry;
  }
  async get(taskId) {
    const runtime = currentTaskRuntime();
    if (!runtime) {
      const record2 = await this.registry.get(taskId, currentTaskOwner());
      if (!record2) {
        throw taskNotFound(taskId);
      }
      if (record2.status === "expired" || this.registry.isTaskExpired(record2)) {
        throw taskExpired(taskId);
      }
      return toTaskView(record2);
    }
    const scope = await resolveTaskScopeForCall(runtime.call, runtime);
    const record = await this.registry.getScoped(scope, taskId);
    if (!record) {
      throw taskNotFound(taskId);
    }
    await authorizeTaskForCall(runtime.call, runtime, "get", taskRefFromRecord(record, scope));
    if (this.registry.isTaskExpired(record)) {
      throw taskExpired(taskId);
    }
    if (isTerminal(record.status)) {
      await authorizeTaskForCall(runtime.call, runtime, "readResult", taskRefFromRecord(record, scope));
    }
    return toTaskView(record);
  }
  async getByIdempotencyKey(serviceOrKey, method, idempotencyKey) {
    const runtime = currentTaskRuntime();
    if (!runtime) {
      const key = idempotencyKey ?? serviceOrKey;
      const record2 = await this.registry.getByIdempotencyKey(key, currentTaskOwner());
      if (!record2) {
        throw new QrpcError({
          code: QrpcErrorCode.TASK_NOT_FOUND,
          message: `Task for idempotency key '${key}' not found.`,
          origin: "remote"
        });
      }
      if (record2.status === "expired" || this.registry.isTaskExpired(record2)) {
        throw taskExpired(record2.taskId);
      }
      return toTaskView(record2);
    }
    const scope = await resolveTaskScopeForCall(runtime.call, runtime);
    let record;
    if (method !== void 0 && idempotencyKey !== void 0) {
      record = await this.registry.getByIdempotencyKeyScoped(
        scope,
        serviceOrKey,
        method,
        idempotencyKey
      );
    } else if (method === void 0 && idempotencyKey === void 0) {
      const matches = await this.registry.findByIdempotencyKeyScoped(scope, serviceOrKey);
      if (matches.length > 1) {
        throw new QrpcError({
          code: QrpcErrorCode.INVALID_REQUEST,
          message: "Ambiguous task lookup: specify service and method.",
          origin: "remote"
        });
      }
      record = matches[0];
    } else {
      throw new QrpcError({
        code: QrpcErrorCode.INVALID_REQUEST,
        message: "Task lookup requires service, method and idempotency key.",
        origin: "remote"
      });
    }
    if (!record) {
      throw new QrpcError({
        code: QrpcErrorCode.TASK_NOT_FOUND,
        message: `Task for idempotency key '${idempotencyKey ?? serviceOrKey}' not found.`,
        origin: "remote"
      });
    }
    await authorizeTaskForCall(runtime.call, runtime, "getByKey", taskRefFromRecord(record, scope));
    if (this.registry.isTaskExpired(record)) {
      throw taskExpired(record.taskId);
    }
    if (isTerminal(record.status)) {
      await authorizeTaskForCall(runtime.call, runtime, "readResult", taskRefFromRecord(record, scope));
    }
    return toTaskView(record);
  }
  async cancel(taskId) {
    const runtime = currentTaskRuntime();
    if (!runtime) {
      return toTaskView(await this.registry.cancel(taskId, currentTaskOwner()));
    }
    const scope = await resolveTaskScopeForCall(runtime.call, runtime);
    const record = await this.registry.getScoped(scope, taskId);
    if (!record) {
      throw taskNotFound(taskId);
    }
    await authorizeTaskForCall(runtime.call, runtime, "cancel", taskRefFromRecord(record, scope));
    if (this.registry.isTaskExpired(record)) {
      throw taskExpired(taskId);
    }
    await this.registry.requestCancelScoped(scope, taskId);
    return toTaskView(await this.registry.getScoped(scope, taskId));
  }
  async requestCancel(taskId) {
    const runtime = currentTaskRuntime();
    if (!runtime) {
      return this.registry.requestCancel(taskId, currentTaskOwner());
    }
    const scope = await resolveTaskScopeForCall(runtime.call, runtime);
    const record = await this.registry.getScoped(scope, taskId);
    if (!record) {
      throw taskNotFound(taskId);
    }
    await authorizeTaskForCall(runtime.call, runtime, "cancel", taskRefFromRecord(record, scope));
    if (this.registry.isTaskExpired(record)) {
      throw taskExpired(taskId);
    }
    return this.registry.requestCancelScoped(scope, taskId);
  }
  async wait(taskId, timeoutMs) {
    const runtime = currentTaskRuntime();
    if (!runtime) {
      const waited2 = await this.registry.wait(taskId, timeoutMs, currentTaskOwner());
      if (waited2.status === "expired" || this.registry.isTaskExpired(waited2)) {
        throw taskExpired(taskId);
      }
      return toTaskView(waited2);
    }
    const scope = await resolveTaskScopeForCall(runtime.call, runtime);
    const record = await this.registry.getScoped(scope, taskId);
    if (!record) {
      throw taskNotFound(taskId);
    }
    await authorizeTaskForCall(runtime.call, runtime, "wait", taskRefFromRecord(record, scope));
    if (this.registry.isTaskExpired(record)) {
      throw taskExpired(taskId);
    }
    const waited = await this.registry.waitScoped(
      scope,
      taskId,
      timeoutMs,
      runtime.call.signal
    );
    if (this.registry.isTaskExpired(waited)) {
      await authorizeTaskForCall(runtime.call, runtime, "readResult", taskRefFromRecord(waited, scope));
      throw taskExpired(taskId);
    }
    await authorizeTaskForCall(runtime.call, runtime, "readResult", taskRefFromRecord(waited, scope));
    return toTaskView(waited);
  }
};

// src/local.ts
var Qrpclient = class {
  constructor(rpcChannel) {
    this.rpcClientVersion = "0.1b";
    this.rpcChannel = rpcChannel;
  }
  async remoteCall(method, args, additionID, options) {
    const reqData = {
      mjRPCClient: this.rpcClientVersion,
      method,
      args,
      additionID,
      id: getUniqueID()
    };
    let data;
    try {
      data = await this.rpcChannel.send(reqData, options);
    } catch (e) {
      const error = e instanceof QrpcError ? e.toInfo() : {
        code: QrpcErrorCode.INTERNAL_ERROR,
        message: e?.message ?? String(e),
        origin: "transport",
        data: serializationError(e)
      };
      return {
        isErr: true,
        local: {
          isErr: true,
          error
        },
        request: reqData
      };
    }
    const result = {
      isErr: false,
      local: {
        isErr: false
      },
      remote: data,
      request: reqData,
      taskId: data.taskId
    };
    if (data == void 0 || typeof data.isErr !== "boolean") {
      result.isErr = true;
      result.local.isErr = true;
      result.local.error = {
        code: QrpcErrorCode.INVALID_RESPONSE,
        message: "RPC return data format error.",
        origin: "transport"
      };
      return result;
    }
    if (!data.isErr) {
      result.isErr = false;
      result.data = data.remoteReturned;
    } else {
      result.isErr = true;
      result.data = data.error;
    }
    return result;
  }
};
var QrpcClientFactory = class {
  constructor(rpcChannel, additionID = "default") {
    this.client = new Qrpclient(rpcChannel);
    this.rpcChannel = rpcChannel;
    this.additionID = additionID;
  }
  /** The underlying transport (channel). */
  get transport() {
    return this.rpcChannel;
  }
  /** Whether the configured transport supports server push. */
  get supportsServerPush() {
    return this.rpcChannel.supportsServerPush === true;
  }
  /**
   * Expose a local service object so the server can push calls to it. Only
   * supported by bidirectional transports (WebSocket). Pass `methods` to
   * restrict which methods a remote server may invoke.
   */
  expose(service, options) {
    const channel = this.rpcChannel;
    if (typeof channel.onCall !== "function") {
      throw new Error("The configured transport does not support server push.");
    }
    const allowedMethods = options?.methods ? new Set(options.methods) : void 0;
    const dispatcher = new qRPCServer(service);
    channel.onCall(async (request) => {
      if (allowedMethods && !allowedMethods.has(request.method)) {
        return {
          isErr: true,
          error: {
            code: QrpcErrorCode.FORBIDDEN,
            message: `Server push method '${request.method}' is not allowed.`,
            origin: "remote"
          }
        };
      }
      try {
        dispatcher.checkRequestType(request);
        return await dispatcher.parseMethod(request);
      } catch (e) {
        if (e instanceof QrpcError) {
          return { isErr: true, error: { ...e.toInfo(), origin: "remote" } };
        }
        return {
          isErr: true,
          error: {
            code: QrpcErrorCode.INTERNAL_ERROR,
            message: "Error occours when handling push call.",
            origin: "remote",
            data: serializationError(e)
          }
        };
      }
    });
    if (typeof channel.onNotify === "function") {
      channel.onNotify(async (request) => {
        if (allowedMethods && !allowedMethods.has(request.method)) {
          return;
        }
        try {
          dispatcher.checkRequestType(request);
          await dispatcher.parseMethod(request);
        } catch (e) {
        }
      });
    }
  }
  /**
   * Strongly typed variant of {@link load}: methods are mapped to async
   * functions and non-function properties are excluded.
   */
  loadRemote() {
    return this.load();
  }
  load() {
    return this.createProxy(this.additionID);
  }
  /** Load a proxy bound to a different additionID (e.g. the task service). */
  loadFor(additionID) {
    return this.createProxy(additionID);
  }
  /** Convenience proxy for the built-in task service. */
  tasks() {
    return this.createProxy(QRPC_TASK_SERVICE);
  }
  /** Typed single call with per-call task/idempotency options. */
  async call(method, args = [], options) {
    const res = await this.client.remoteCall(method, args, this.additionID, options);
    if (!res.isErr) {
      return res.data;
    }
    throw this.toError(res);
  }
  /** Like call(), but also returns the task id when task semantics are used. */
  async callTask(method, args = [], options) {
    const res = await this.client.remoteCall(method, args, this.additionID, options);
    if (!res.isErr) {
      return { taskId: res.taskId, data: res.data };
    }
    throw this.toError(res);
  }
  toError(res) {
    const info = res.remote?.error ?? res.local.error ?? {
      code: QrpcErrorCode.INTERNAL_ERROR,
      message: "unexpect error.",
      origin: "local"
    };
    return new QrpcError(info, res.request.id);
  }
  createProxy(additionID) {
    const methodCache = /* @__PURE__ */ new Map();
    const reserved = /* @__PURE__ */ new Set([
      "then",
      "catch",
      "finally",
      "toJSON",
      "inspect",
      "constructor",
      "prototype",
      "__proto__",
      "toString",
      "valueOf"
    ]);
    return new Proxy({}, {
      get: (target, props) => {
        if (typeof props !== "string" || reserved.has(props)) {
          return void 0;
        }
        const cached = methodCache.get(props);
        if (cached) {
          return cached;
        }
        const method = async (...args) => {
          const res = await this.client.remoteCall(props, args, additionID);
          if (!res.isErr) {
            return res.data;
          }
          throw this.toError(res);
        };
        methodCache.set(props, method);
        return method;
      }
    });
  }
};

// src/metrics.ts
var QrpcMetricName = {
  CALL_TOTAL: "qrpc_call_total",
  CALL_DURATION_MS: "qrpc_call_duration_ms",
  CALL_ERRORS_TOTAL: "qrpc_call_errors_total",
  CONNECTIONS_TOTAL: "qrpc_connections_total",
  CONNECTIONS: "qrpc_connections",
  INFLIGHT_CALLS: "qrpc_inflight_calls",
  PENDING_CALLS: "qrpc_pending_calls",
  TASKS: "qrpc_tasks",
  OVERLOADED_REJECTED_TOTAL: "qrpc_overloaded_rejected_total",
  NOTIFY_REJECTED_TOTAL: "qrpc_notify_rejected_total",
  STREAM_REJECTED_TOTAL: "qrpc_stream_rejected_total",
  AUDIT_DROPPED_TOTAL: "qrpc_audit_dropped_total",
  AUDIT_FAILURES_TOTAL: "qrpc_audit_failures_total",
  TASK_QUOTA_REJECTED_TOTAL: "qrpc_task_quota_rejected_total"
};
var MAX_LABEL_LENGTH = 128;
var TASK_ID_LABEL = /(task[-_]?id|request[-_]?id)/i;
var SAFE_LABEL_KEY = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
var normalizeLabelValue = (value) => {
  const text = String(value ?? "");
  if (text.length <= MAX_LABEL_LENGTH) {
    return text;
  }
  return `${text.slice(0, MAX_LABEL_LENGTH)}\u2026`;
};
var normalizeLabels = (labels) => {
  if (!labels) {
    return void 0;
  }
  const out = {};
  for (const key of Object.keys(labels).sort()) {
    if (!SAFE_LABEL_KEY.test(key)) {
      continue;
    }
    if (TASK_ID_LABEL.test(key)) {
      out[key] = "redacted";
      continue;
    }
    out[key] = normalizeLabelValue(labels[key]);
  }
  return Object.keys(out).length > 0 ? out : void 0;
};
var metricKey = (name, labels) => {
  if (!labels) {
    return name;
  }
  const parts = Object.keys(labels).sort().map((key) => `${key}=${labels[key]}`);
  return parts.length > 0 ? `${name}{${parts.join(",")}}` : name;
};
var percentile = (sorted, p) => {
  if (sorted.length === 0) {
    return 0;
  }
  const index = Math.min(sorted.length - 1, Math.ceil(p / 100 * sorted.length) - 1);
  return sorted[index];
};
var emitQrpcMetric = (metrics, event) => {
  if (!metrics?.onMetric) {
    return;
  }
  try {
    const result = metrics.onMetric(event);
    if (result && typeof result.then === "function") {
      result.then(void 0, () => void 0);
    }
  } catch (e) {
  }
};
var QrpcMetricsRegistry = class {
  constructor(options = {}) {
    this.counters = /* @__PURE__ */ new Map();
    this.gauges = /* @__PURE__ */ new Map();
    this.histogramValues = /* @__PURE__ */ new Map();
    this.seriesKeys = /* @__PURE__ */ new Set();
    this.maxSeries = options.maxSeries ?? 1e3;
    this.maxSamplesPerSeries = options.maxSamplesPerSeries ?? 1e3;
  }
  resolveKey(name, labels) {
    const normalized = normalizeLabels(labels);
    const key = metricKey(name, normalized);
    if (this.seriesKeys.has(key) || this.maxSeries <= 0) {
      return key;
    }
    if (this.seriesKeys.size >= this.maxSeries) {
      return metricKey(name, { overflow: "true" });
    }
    this.seriesKeys.add(key);
    return key;
  }
  onMetric(event) {
    if (!event || !Number.isFinite(event.value)) {
      return;
    }
    const key = this.resolveKey(event.name, event.labels);
    switch (event.type) {
      case "counter":
        this.counters.set(key, (this.counters.get(key) ?? 0) + event.value);
        return;
      case "gauge":
        this.gauges.set(key, event.value);
        return;
      case "histogram": {
        const values = this.histogramValues.get(key) ?? [];
        values.push(event.value);
        const limit = Math.max(1, this.maxSamplesPerSeries);
        if (values.length > limit) {
          values.splice(0, values.length - limit);
        }
        this.histogramValues.set(key, values);
        return;
      }
      default:
        return;
    }
  }
  snapshot() {
    const histograms = {};
    for (const [key, values] of this.histogramValues) {
      const sorted = [...values].sort((a, b) => a - b);
      const sum = sorted.reduce((acc, value) => acc + value, 0);
      histograms[key] = {
        count: sorted.length,
        min: sorted[0] ?? 0,
        max: sorted[sorted.length - 1] ?? 0,
        sum,
        avg: sorted.length > 0 ? sum / sorted.length : 0,
        p50: percentile(sorted, 50),
        p95: percentile(sorted, 95),
        p99: percentile(sorted, 99)
      };
    }
    return {
      counters: Object.fromEntries(this.counters),
      gauges: Object.fromEntries(this.gauges),
      histograms
    };
  }
};

// src/registry.ts
var DEFAULT_SERVICE_NAME = "default";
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
  resolveTarget(additionID) {
    const explicit = this.dispatchers.get(additionID);
    if (explicit) {
      return { dispatcher: explicit, service: additionID };
    }
    if (this.fallback) {
      return { dispatcher: this.fallback, service: DEFAULT_SERVICE_NAME };
    }
    return void 0;
  }
  resolveRoute(reqData) {
    const target = this.resolveTarget(reqData.additionID);
    if (!target) {
      return {
        service: reqData.additionID,
        method: reqData.method,
        found: false,
        callable: false
      };
    }
    const resolver = target.dispatcher.resolveRoute;
    if (!resolver) {
      return {
        service: target.service,
        method: reqData.method,
        found: true,
        callable: true
      };
    }
    const mapResult = (resolved) => ({
      service: target.service,
      method: resolved.method,
      found: resolved.found,
      callable: resolved.callable
    });
    const result = resolver.call(target.dispatcher, reqData);
    if (result && typeof result.then === "function") {
      return Promise.resolve(result).then(mapResult);
    }
    return mapResult(result);
  }
  validatePolicySupport() {
    const seen = /* @__PURE__ */ new Set();
    const check = (dispatcher) => {
      if (seen.has(dispatcher)) {
        return;
      }
      seen.add(dispatcher);
      if (typeof dispatcher.validatePolicySupport === "function") {
        dispatcher.validatePolicySupport();
        return;
      }
      if (typeof dispatcher.resolveRoute !== "function") {
        throw new Error("Protected mode requires every registered dispatcher to provide resolveRoute().");
      }
    };
    for (const dispatcher of this.dispatchers.values()) {
      check(dispatcher);
    }
    if (this.fallback) {
      check(this.fallback);
    }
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

// src/local-channel/index.ts
var local_channel_exports = {};
__export(local_channel_exports, {
  AxoisChannel: () => AxoisChannel,
  DummyProtocol: () => DummyProtocol,
  FetchChannel: () => FetchChannel,
  WebSocketChannel: () => WebSocketChannel,
  dummyChannel: () => dummyChannel
});

// src/local-channel/dummyProtocol.ts
var DummyProtocol = class {
  constructor(cb) {
    this.cb = cb;
  }
  async send(obj) {
    return await this.cb(obj);
  }
};

// src/local-channel/fetch.ts
var FetchChannel = class {
  constructor(url, options = {}) {
    this.url = url;
    this.type = "http";
    this.supportsServerPush = false;
    this.mode = options.mode ?? "auto";
    this.credentials = options.credentials ?? "same-origin";
    this.headers = options.headers ?? {};
    this.timeout = options.timeout ?? 3e4;
    this.signal = options.signal;
    this.fetchImpl = options.fetch;
  }
  async send(req, options) {
    const fetchImpl = this.fetchImpl ?? (typeof fetch !== "undefined" ? fetch : void 0);
    if (!fetchImpl) {
      throw new Error("FetchChannel requires a global fetch implementation (Node 18+ or a modern browser), or one passed via options.fetch.");
    }
    const callHeaders = this.buildCallHeaders(options);
    const { payload, binaries } = extractBinary(req);
    if (this.mode === "json" && binaries.length > 0) {
      throw new Error('FetchChannel mode "json" cannot send binary payloads. Use mode "auto" or "multipart".');
    }
    const useMultipart = this.mode === "multipart" || this.mode === "auto" && binaries.length > 0;
    const controller = new AbortController();
    let timedOut = false;
    let timer;
    if (this.timeout > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, this.timeout);
    }
    const onExternalAbort = () => controller.abort();
    if (this.signal) {
      if (this.signal.aborted) {
        controller.abort();
      } else {
        this.signal.addEventListener("abort", onExternalAbort);
      }
    }
    try {
      let res;
      if (useMultipart) {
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
        res = await fetchImpl(this.url, {
          method: "POST",
          body: form,
          credentials: this.credentials,
          headers: { ...this.headers, ...callHeaders },
          signal: controller.signal
        });
      } else {
        res = await fetchImpl(this.url, {
          method: "POST",
          body: JSON.stringify(payload),
          credentials: this.credentials,
          headers: { "Content-Type": "application/json", ...this.headers, ...callHeaders },
          signal: controller.signal
        });
      }
      return await this.parseResponse(res);
    } catch (e) {
      if (timedOut) {
        throw new QrpcError({
          code: QrpcErrorCode.TIMEOUT,
          message: `Fetch RPC timeout after ${this.timeout}ms.`,
          origin: "transport"
        });
      }
      if (this.signal?.aborted) {
        throw new QrpcError({
          code: QrpcErrorCode.CONNECTION_CLOSED,
          message: "Fetch request aborted.",
          origin: "transport"
        });
      }
      if (e instanceof QrpcError) {
        throw e;
      }
      throw new QrpcError({
        code: QrpcErrorCode.CONNECTION_FAILED,
        message: e?.message ?? String(e),
        origin: "transport"
      });
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
      if (this.signal) {
        this.signal.removeEventListener("abort", onExternalAbort);
      }
    }
  }
  buildCallHeaders(options) {
    const headers = {};
    if (options?.idempotencyKey) {
      headers["x-qrpc-idempotency-key"] = options.idempotencyKey;
    }
    if (options?.taskId) {
      headers["x-qrpc-task-id"] = options.taskId;
    }
    if (options?.deadline !== void 0) {
      headers["x-qrpc-deadline"] = String(options.deadline);
    }
    if (options?.meta) {
      headers["x-qrpc-meta"] = JSON.stringify(options.meta);
    }
    return headers;
  }
  async parseResponse(res) {
    const contentType = res.headers?.get?.("content-type") || "";
    if (contentType.includes("multipart/form-data")) {
      const form = await res.formData();
      const jsonText = form.get("rpc-json");
      const payload2 = typeof jsonText === "string" ? JSON.parse(jsonText) : jsonText;
      const metaText = form.get("rpc-meta");
      const metaList = typeof metaText === "string" ? JSON.parse(metaText) : [];
      const metaById = /* @__PURE__ */ new Map();
      for (const meta of metaList) {
        if (meta && meta.id) {
          metaById.set(meta.id, meta);
        }
      }
      const entries = [];
      form.forEach((value, key) => {
        if (key !== "rpc-json" && key !== "rpc-meta") {
          entries.push([key, value]);
        }
      });
      const binaries = [];
      for (const [key, value] of entries) {
        const data = typeof Blob !== "undefined" && value instanceof Blob ? await value.arrayBuffer() : value;
        binaries.push({ id: key, data, meta: metaById.get(key) });
      }
      return restoreBinary(payload2, binaries);
    }
    let raw = "";
    try {
      raw = await res.text();
    } catch (e) {
      raw = "";
    }
    let payload;
    if (raw) {
      try {
        payload = JSON.parse(raw);
      } catch (e) {
        payload = void 0;
      }
    }
    if (payload && typeof payload.isErr === "boolean") {
      return restoreBinary(payload, []);
    }
    if (!res.ok) {
      const detail = raw ? `: ${raw.slice(0, 200)}` : "";
      throw new QrpcError({
        code: QrpcErrorCode.HTTP_ERROR,
        message: `HTTP ${res.status} ${res.statusText}${detail}`.trim(),
        origin: "transport"
      });
    }
    return restoreBinary(payload, []);
  }
};

// src/local-channel/http.ts
import axios from "axios";
var AxoisChannel = class {
  constructor(remotePath, postMode = "json", axiosOptions) {
    this.remotePath = remotePath;
    this.postMode = postMode;
    this.axiosOptions = axiosOptions;
    this.type = "http";
    this.supportsServerPush = false;
  }
  async send(req, options) {
    const { payload, binaries } = extractBinary(req);
    const callHeaders = this.buildCallHeaders(options);
    if (this.postMode == "multipart") {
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
      const res2 = await axios.post(this.remotePath, form, {
        validateStatus: () => true,
        ...this.axiosOptions,
        headers: {
          ...this.axiosOptions?.headers,
          ...callHeaders
        }
      });
      return this.parseResponse(res2);
    }
    const res = await axios.post(this.remotePath, payload, {
      withCredentials: true,
      ...this.axiosOptions,
      validateStatus: () => true,
      headers: {
        "mjRPCClient": req.mjRPCClient,
        ...this.axiosOptions?.headers,
        ...callHeaders
      }
    });
    return this.parseResponse(res);
  }
  buildCallHeaders(options) {
    const headers = {};
    if (options?.idempotencyKey) {
      headers["x-qrpc-idempotency-key"] = options.idempotencyKey;
    }
    if (options?.taskId) {
      headers["x-qrpc-task-id"] = options.taskId;
    }
    if (options?.deadline !== void 0) {
      headers["x-qrpc-deadline"] = String(options.deadline);
    }
    if (options?.meta) {
      headers["x-qrpc-meta"] = JSON.stringify(options.meta);
    }
    return headers;
  }
  parseResponse(res) {
    const contentType = String(res.headers?.["content-type"] ?? "");
    if (contentType.includes("multipart/form-data")) {
      throw new QrpcError({
        code: QrpcErrorCode.INVALID_RESPONSE,
        message: "AxoisChannel cannot decode multipart response bodies. Use FetchChannel to receive binary return values.",
        origin: "transport"
      });
    }
    const data = res.data;
    if (data && typeof data.isErr === "boolean") {
      return restoreBinary(data, []);
    }
    if (res.status < 200 || res.status >= 300) {
      throw new QrpcError({
        code: QrpcErrorCode.HTTP_ERROR,
        message: `HTTP ${res.status} ${res.statusText}`,
        origin: "transport"
      });
    }
    return restoreBinary(data, []);
  }
};
var dummyChannel = class {
  constructor(dummyProtocol) {
    this.dummyProtocol = dummyProtocol;
  }
  async send(req, options) {
    return this.dummyProtocol.send(req);
  }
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

// src/wsProtocol.ts
var QRPC_PROTOCOL_VERSION = 2;
var QRPC_CANCEL_CANCELLING_CAPABILITY = "cancel-cancelling";
var isQrpcMessageV2 = (value) => {
  return !!value && typeof value === "object" && value.v === QRPC_PROTOCOL_VERSION && typeof value.type === "string";
};

// src/local-channel/websocket.ts
var WS_OPEN = 1;
var WS_HIGH_WATER_MARK = 1024 * 1024;
var delay2 = (ms) => new Promise((resolve) => {
  const timer = setTimeout(resolve, ms);
  if (typeof timer.unref === "function") {
    timer.unref();
  }
});
var WebSocketChannel = class {
  constructor(url, options = {}) {
    this.url = url;
    this.type = "websocket";
    this.supportsServerPush = true;
    this.pending = /* @__PURE__ */ new Map();
    this.cancelWaiters = /* @__PURE__ */ new Map();
    this.streams = /* @__PURE__ */ new Map();
    this.sendChain = Promise.resolve();
    this.closedByUser = false;
    this.reconnectAttempts = 0;
    this.autoReconnect = options.autoReconnect ?? false;
    this.reconnectInterval = options.reconnectInterval ?? 1e3;
    this.maxReconnectInterval = options.maxReconnectInterval ?? 3e4;
    this.maxReconnectAttempts = options.maxReconnectAttempts ?? Infinity;
    this.requestTimeout = options.requestTimeout ?? 3e4;
    this.binaryType = options.binaryType ?? "blob";
    this.maxPending = options.maxPending ?? 1024;
    this.maxBufferedBytes = options.maxBufferedBytes ?? 32 * 1024 * 1024;
    this.heartbeatInterval = options.heartbeatInterval ?? 15e3;
    this.heartbeatTimeout = options.heartbeatTimeout ?? 5e3;
    this.protocols = options.protocols;
    this.callbacks = { onOpen: options.onOpen, onClose: options.onClose, onError: options.onError };
    if (options.createSocket) {
      this.socketFactory = options.createSocket;
    } else {
      const Ctor = options.WebSocket ?? (typeof WebSocket !== "undefined" ? WebSocket : void 0);
      if (!Ctor) {
        throw new Error('WebSocketChannel requires a WebSocket implementation. In Node, pass options.WebSocket (e.g. from the "ws" package) or options.createSocket.');
      }
      this.socketFactory = (u, p) => new Ctor(u, p);
    }
  }
  setAutoReconnect(enabled) {
    this.autoReconnect = enabled;
  }
  getAutoReconnect() {
    return this.autoReconnect;
  }
  onCall(handler) {
    this.pushHandler = handler;
  }
  /** Register a handler for server-initiated one-way notifications. */
  onNotify(handler) {
    this.notifyHandler = handler;
  }
  /** Register a handler for server-initiated streams. */
  onStream(handler) {
    this.streamHandler = handler;
  }
  connect() {
    this.closedByUser = false;
    return this.ensureOpen();
  }
  async send(req, options) {
    const meta = { ...options?.meta ?? {} };
    if (this.requestTimeout > 0) {
      meta.timeout = this.requestTimeout;
    }
    if (options?.taskId !== void 0) {
      meta.taskId = options.taskId;
    }
    if (options?.idempotencyKey !== void 0) {
      meta.idempotencyKey = options.idempotencyKey;
    }
    if (options?.deadline !== void 0) {
      meta.deadline = options.deadline;
    }
    const message = {
      v: QRPC_PROTOCOL_VERSION,
      type: "call",
      id: req.id,
      service: req.additionID,
      method: req.method,
      args: req.args,
      meta: Object.keys(meta).length > 0 ? meta : void 0,
      capabilities: [QRPC_CANCEL_CANCELLING_CAPABILITY]
    };
    const frame = await encodeFrame(message);
    return new Promise((resolve, reject) => {
      const call = { resolve, reject };
      if (this.pending.has(req.id)) {
        reject(new QrpcError({
          code: QrpcErrorCode.DUPLICATE_REQUEST_ID,
          message: `Duplicate RPC id '${req.id}'.`,
          origin: "local"
        }));
        return;
      }
      if (this.pending.size >= this.maxPending) {
        reject(new QrpcError({
          code: QrpcErrorCode.OVERLOADED,
          message: `Too many in-flight calls (${this.pending.size}).`,
          origin: "local"
        }));
        return;
      }
      if (this.socket && (this.socket.bufferedAmount ?? 0) > this.maxBufferedBytes) {
        reject(new QrpcError({
          code: QrpcErrorCode.OVERLOADED,
          message: "WebSocket send buffer is full.",
          origin: "transport"
        }));
        return;
      }
      if (this.requestTimeout > 0) {
        call.timer = setTimeout(() => {
          if (this.pending.get(req.id) === call) {
            this.pending.delete(req.id);
            reject(new QrpcError({
              code: QrpcErrorCode.TIMEOUT,
              message: `WebSocket RPC timeout after ${this.requestTimeout}ms.`,
              origin: "transport"
            }));
          }
        }, this.requestTimeout);
      }
      this.pending.set(req.id, call);
      this.ensureOpen().then(() => this.enqueueSend(async () => {
        if (this.pending.get(req.id) !== call) {
          return;
        }
        await this.waitForCapacity();
        if (this.pending.get(req.id) !== call) {
          return;
        }
        this.socket.send(frame);
      })).catch((e) => {
        if (this.pending.get(req.id) === call) {
          this.pending.delete(req.id);
          if (call.timer) {
            clearTimeout(call.timer);
          }
          reject(e);
        }
      });
    });
  }
  /** Fire-and-forget notification (no result expected). */
  async notify(method, args = [], additionID = "default") {
    const message = {
      v: QRPC_PROTOCOL_VERSION,
      type: "notify",
      service: additionID,
      method,
      args
    };
    await this.sendRaw(message);
  }
  /** Request cooperative cancellation and await the final server ack. */
  async cancel(id, reason) {
    const existingWaiter = this.cancelWaiters.get(id);
    if (existingWaiter) {
      return existingWaiter.promise;
    }
    await this.ensureOpen();
    const message = {
      v: QRPC_PROTOCOL_VERSION,
      type: "cancel",
      id,
      reason
    };
    const frame = await encodeFrame(message);
    let resolveWaiter;
    let rejectWaiter;
    const waiter = new Promise((resolve, reject) => {
      resolveWaiter = resolve;
      rejectWaiter = reject;
    });
    const timeout = this.requestTimeout > 0 ? this.requestTimeout : 3e4;
    const entry = {
      promise: waiter,
      resolve: resolveWaiter,
      reject: rejectWaiter
    };
    entry.timer = setTimeout(() => {
      if (this.cancelWaiters.get(id) === entry) {
        this.cancelWaiters.delete(id);
      }
      entry.reject(new QrpcError({
        code: QrpcErrorCode.TIMEOUT,
        message: `Cancel ack timeout after ${timeout}ms.`,
        origin: "transport"
      }));
    }, timeout);
    this.cancelWaiters.set(id, entry);
    try {
      await this.enqueueSend(async () => {
        await this.waitForCapacity();
        this.socket.send(frame);
      });
    } catch (e) {
      if (this.cancelWaiters.get(id) === entry) {
        if (entry.timer) {
          clearTimeout(entry.timer);
        }
        this.cancelWaiters.delete(id);
      }
      entry.reject(e);
    }
    const ack = await waiter;
    const call = this.pending.get(id);
    if (call && (ack.status === "cancelled" || ack.status === "unknown")) {
      this.pending.delete(id);
      if (call.timer) {
        clearTimeout(call.timer);
      }
      call.reject(new QrpcError({
        code: QrpcErrorCode.CANCELLED,
        message: `Call '${id}' cancelled.`,
        origin: "local"
      }));
    }
    return ack;
  }
  getStats() {
    return {
      connected: !!this.socket && this.socket.readyState === WS_OPEN,
      pending: this.pending.size,
      bufferedAmount: this.socket?.bufferedAmount ?? 0,
      reconnectAttempts: this.reconnectAttempts
    };
  }
  close(code, reason) {
    this.closedByUser = true;
    this.connecting = void 0;
    this.stopHeartbeat();
    if (this.socket) {
      this.socket.close(code, reason);
    }
    this.rejectAll(new QrpcError({
      code: QrpcErrorCode.CONNECTION_CLOSED,
      message: "WebSocket channel closed.",
      origin: "local"
    }));
  }
  enqueueSend(task) {
    const run = this.sendChain.then(task, task);
    this.sendChain = run.then(() => void 0, () => void 0);
    return run;
  }
  async waitForCapacity() {
    while (this.socket && (this.socket.bufferedAmount ?? 0) > WS_HIGH_WATER_MARK) {
      if (this.socket.readyState !== WS_OPEN) {
        throw new QrpcError({
          code: QrpcErrorCode.CONNECTION_CLOSED,
          message: "WebSocket connection closed.",
          origin: "transport"
        });
      }
      await delay2(5);
    }
  }
  async sendRaw(message) {
    const frame = await encodeFrame(message);
    await this.enqueueSend(async () => {
      if (!this.socket || this.socket.readyState !== WS_OPEN) {
        throw new QrpcError({
          code: QrpcErrorCode.CONNECTION_CLOSED,
          message: "WebSocket connection closed.",
          origin: "transport"
        });
      }
      await this.waitForCapacity();
      if (this.socket && this.socket.readyState === WS_OPEN) {
        this.socket.send(frame);
      }
    });
  }
  ensureOpen() {
    if (this.socket && this.socket.readyState === WS_OPEN) {
      return Promise.resolve();
    }
    if (this.connecting) {
      return this.connecting;
    }
    this.connecting = this.connectWithRetry();
    return this.connecting;
  }
  backoffDelay() {
    const exponent = Math.max(0, this.reconnectAttempts - 1);
    const base = Math.min(this.reconnectInterval * Math.pow(2, exponent), this.maxReconnectInterval);
    const jitter = 1 + (Math.random() * 0.4 - 0.2);
    return Math.max(0, Math.round(base * jitter));
  }
  async connectWithRetry() {
    try {
      while (!this.closedByUser) {
        try {
          await this.openOnce();
          this.reconnectAttempts = 0;
          return;
        } catch (e) {
          if (!this.autoReconnect || this.reconnectAttempts >= this.maxReconnectAttempts) {
            throw e;
          }
          this.reconnectAttempts++;
          await delay2(this.backoffDelay());
        }
      }
      throw new QrpcError({
        code: QrpcErrorCode.CONNECTION_CLOSED,
        message: "WebSocket channel closed.",
        origin: "transport"
      });
    } finally {
      this.connecting = void 0;
    }
  }
  openOnce() {
    return new Promise((resolve, reject) => {
      let settled = false;
      const socket = this.socketFactory(this.url, this.protocols);
      this.socket = socket;
      try {
        socket.binaryType = "arraybuffer";
      } catch (e) {
      }
      socket.onopen = () => {
        settled = true;
        this.startHeartbeat();
        this.callbacks.onOpen?.();
        resolve();
      };
      socket.onmessage = (event) => this.handleMessage(event?.data);
      socket.onerror = (event) => {
        this.callbacks.onError?.(event);
        if (!settled) {
          settled = true;
          reject(new QrpcError({
            code: QrpcErrorCode.CONNECTION_FAILED,
            message: `WebSocket connection error: ${this.url}`,
            origin: "transport"
          }));
        }
      };
      socket.onclose = (event) => {
        const isCurrent = this.socket === socket;
        if (isCurrent) {
          this.socket = void 0;
        }
        this.callbacks.onClose?.(event);
        if (!settled) {
          settled = true;
          reject(new QrpcError({
            code: QrpcErrorCode.CONNECTION_CLOSED,
            message: `WebSocket connection closed before opening: ${this.url}`,
            origin: "transport"
          }));
          return;
        }
        if (isCurrent) {
          this.handleClose();
        }
      };
    });
  }
  handleMessage(data) {
    let message;
    try {
      message = decodeFrame(data, this.binaryType);
    } catch (e) {
      try {
        this.socket?.close(1002, "invalid frame");
      } catch (closeError) {
      }
      return;
    }
    if (!isQrpcMessageV2(message)) {
      try {
        this.socket?.close(1002, "invalid message");
      } catch (closeError) {
      }
      return;
    }
    switch (message.type) {
      case "result": {
        const call = this.pending.get(message.id);
        if (!call) {
          return;
        }
        this.pending.delete(message.id);
        if (call.timer) {
          clearTimeout(call.timer);
        }
        call.resolve(this.toRpcResponse(message));
        return;
      }
      case "call": {
        const request = {
          mjRPCClient: "2.0",
          method: message.method,
          args: message.args ?? [],
          additionID: message.service ?? "default",
          id: message.id
        };
        void this.handleIncomingCall(message.id, request);
        return;
      }
      case "notify": {
        const request = {
          mjRPCClient: "2.0",
          method: message.method,
          args: message.args ?? [],
          additionID: message.service ?? "default",
          id: `notify_${getUniqueID()}`
        };
        void this.handleIncomingNotify(request);
        return;
      }
      case "ping": {
        void this.sendRaw({
          v: QRPC_PROTOCOL_VERSION,
          type: "pong",
          id: message.id
        }).catch(() => void 0);
        return;
      }
      case "pong": {
        this.handlePong(message.id);
        return;
      }
      case "cancel-ack": {
        if (message.status === "cancelling") {
          return;
        }
        if (message.status === "cancelled" || message.status === "unknown") {
          const call = this.pending.get(message.id);
          if (call) {
            this.pending.delete(message.id);
            if (call.timer) {
              clearTimeout(call.timer);
            }
            call.reject(new QrpcError({
              code: QrpcErrorCode.CANCELLED,
              message: `Call '${message.id}' cancelled.`,
              origin: "local"
            }));
          }
        }
        const entry = this.cancelWaiters.get(message.id);
        if (entry) {
          if (entry.timer) {
            clearTimeout(entry.timer);
          }
          this.cancelWaiters.delete(message.id);
          entry.resolve(message);
        }
        return;
      }
      case "stream-open": {
        this.handleStreamOpen(message);
        return;
      }
      case "stream-data": {
        this.handleStreamData(message);
        return;
      }
      case "stream-end": {
        this.handleStreamEnd(message);
        return;
      }
      case "stream-cancel": {
        const state = this.streams.get(message.id);
        if (state) {
          state.ended = true;
          state.endError = {
            code: QrpcErrorCode.CONNECTION_CLOSED,
            message: "Stream cancelled by server.",
            origin: "remote"
          };
          state.endHandler?.(state.endError);
          this.streams.delete(message.id);
        }
        return;
      }
      default:
        return;
    }
  }
  toRpcResponse(message) {
    if (message.error) {
      return { isErr: true, error: message.error };
    }
    return { isErr: false, remoteReturned: message.result };
  }
  async handleIncomingCall(id, request) {
    let result;
    if (!this.pushHandler) {
      result = {
        v: QRPC_PROTOCOL_VERSION,
        type: "result",
        id,
        error: {
          code: QrpcErrorCode.METHOD_NOT_FOUND,
          message: "No server-push handler registered on this client.",
          origin: "remote"
        }
      };
    } else {
      try {
        const response = await this.pushHandler(request);
        result = response.isErr ? {
          v: QRPC_PROTOCOL_VERSION,
          type: "result",
          id,
          error: response.error ?? {
            code: QrpcErrorCode.INTERNAL_ERROR,
            message: "Server push failed.",
            origin: "remote"
          }
        } : {
          v: QRPC_PROTOCOL_VERSION,
          type: "result",
          id,
          result: response.remoteReturned
        };
      } catch (e) {
        result = {
          v: QRPC_PROTOCOL_VERSION,
          type: "result",
          id,
          error: e instanceof QrpcError ? { ...e.toInfo(), origin: "remote" } : {
            code: QrpcErrorCode.INTERNAL_ERROR,
            message: "Error occours in server-push handler.",
            origin: "remote",
            data: serializationError(e)
          }
        };
      }
    }
    try {
      await this.sendRaw(result);
    } catch (e) {
    }
  }
  async handleIncomingNotify(request) {
    if (!this.notifyHandler) {
      return;
    }
    try {
      await this.notifyHandler(request);
    } catch (e) {
    }
  }
  handleStreamOpen(message) {
    const state = {
      stream: void 0,
      pendingData: [],
      ended: false
    };
    const stream = {
      id: message.id,
      meta: message.meta,
      onData: (handler) => {
        state.dataHandler = handler;
        for (const item of state.pendingData) {
          handler(item.data, item.seq);
        }
        state.pendingData = [];
      },
      onEnd: (handler) => {
        state.endHandler = handler;
        if (state.ended) {
          handler(state.endError);
        }
      },
      cancel: () => {
        void this.sendRaw({
          v: QRPC_PROTOCOL_VERSION,
          type: "stream-cancel",
          id: message.id
        }).catch(() => void 0);
      }
    };
    state.stream = stream;
    this.streams.set(message.id, state);
    if (this.streamHandler) {
      this.streamHandler(stream);
    } else {
      stream.cancel();
    }
  }
  handleStreamData(message) {
    const state = this.streams.get(message.id);
    if (!state) {
      return;
    }
    if (state.dataHandler) {
      state.dataHandler(message.data, message.seq);
    } else {
      state.pendingData.push({ data: message.data, seq: message.seq });
    }
  }
  handleStreamEnd(message) {
    const state = this.streams.get(message.id);
    if (!state) {
      return;
    }
    state.ended = true;
    state.endError = message.error;
    state.endHandler?.(message.error);
    this.streams.delete(message.id);
  }
  startHeartbeat() {
    this.stopHeartbeat();
    if (this.heartbeatInterval <= 0) {
      return;
    }
    this.heartbeatTimer = setInterval(() => {
      if (this.pingId !== void 0) {
        return;
      }
      this.pingId = getUniqueID();
      void this.sendRaw({
        v: QRPC_PROTOCOL_VERSION,
        type: "ping",
        id: this.pingId
      }).catch(() => void 0);
      this.heartbeatTimeoutTimer = setTimeout(() => {
        this.pingId = void 0;
        try {
          this.socket?.close(4e3, "heartbeat timeout");
        } catch (e) {
        }
      }, this.heartbeatTimeout);
    }, this.heartbeatInterval);
    if (typeof this.heartbeatTimer.unref === "function") {
      this.heartbeatTimer.unref();
    }
  }
  stopHeartbeat() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = void 0;
    }
    if (this.heartbeatTimeoutTimer) {
      clearTimeout(this.heartbeatTimeoutTimer);
      this.heartbeatTimeoutTimer = void 0;
    }
    this.pingId = void 0;
  }
  handlePong(id) {
    if (id !== void 0 && this.pingId !== void 0 && id !== this.pingId) {
      return;
    }
    this.pingId = void 0;
    if (this.heartbeatTimeoutTimer) {
      clearTimeout(this.heartbeatTimeoutTimer);
      this.heartbeatTimeoutTimer = void 0;
    }
  }
  handleClose() {
    this.stopHeartbeat();
    this.rejectAll(new QrpcError({
      code: QrpcErrorCode.CONNECTION_CLOSED,
      message: "WebSocket connection closed.",
      origin: "transport"
    }));
    if (this.autoReconnect && !this.closedByUser) {
      this.connecting = this.connectWithRetry().catch(() => void 0);
    }
  }
  rejectAll(reason) {
    for (const call of this.pending.values()) {
      if (call.timer) {
        clearTimeout(call.timer);
      }
      call.reject(reason);
    }
    this.pending.clear();
    for (const waiter of this.cancelWaiters.values()) {
      if (waiter.timer) {
        clearTimeout(waiter.timer);
      }
      waiter.reject(reason);
    }
    this.cancelWaiters.clear();
  }
};

// src/remote-channel/index.ts
var remote_channel_exports = {};
__export(remote_channel_exports, {
  HttpServerTransport: () => HttpServerTransport,
  QrpcParser: () => QrpcParser,
  QrpcWsServer: () => QrpcWsServer,
  dispatchCall: () => dispatchCall,
  dispatchRequest: () => dispatchRequest,
  rpcErrorResponse: () => rpcErrorResponse
});

// src/utils/redaction.ts
var REDACTED_VALUE = "[REDACTED]";
var MAX_STRING_LENGTH = 500;
var MAX_DEPTH = 6;
var SENSITIVE_KEY = /(authorization|cookie|set-cookie|token|secret|password|passwd|api[-_]?key|credential|header|signature|session)/i;
var isBinaryValue = (value) => {
  if (value === null || value === void 0) {
    return false;
  }
  if (typeof ArrayBuffer !== "undefined" && value instanceof ArrayBuffer) {
    return true;
  }
  if (typeof ArrayBuffer !== "undefined" && ArrayBuffer.isView(value)) {
    return true;
  }
  if (typeof Blob !== "undefined" && value instanceof Blob) {
    return true;
  }
  return false;
};
var binaryLength = (value) => {
  if (typeof value.byteLength === "number") {
    return value.byteLength;
  }
  if (typeof value.size === "number") {
    return value.size;
  }
  return 0;
};
var redactText = (input) => {
  let out = String(input);
  out = out.replace(/\n\s+at\s+[^\n]*/g, "");
  out = out.replace(/\\n\s+at\s+[^"\\]*/g, "");
  out = out.replace(/"stack"\s*:\s*"(?:[^"\\]|\\.)*"/g, '"stack":"[REDACTED]"');
  out = out.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, `$1 ${REDACTED_VALUE}`);
  out = out.replace(
    /\b(token|secret|password|passwd|api[-_]?key|authorization|session|cookie)\b(\s*[:=]\s*)("[^"]*"|[^\s,;]+)/gi,
    `$1$2${REDACTED_VALUE}`
  );
  out = out.replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, REDACTED_VALUE);
  if (out.length > MAX_STRING_LENGTH) {
    out = `${out.slice(0, MAX_STRING_LENGTH)}\u2026[truncated]`;
  }
  return out;
};
var sanitizeValue = (value, options = {}, depth = 0, seen) => {
  const maxDepth = options.maxDepth ?? MAX_DEPTH;
  const redactKeys = options.redactKeys ?? true;
  if (value === null || value === void 0) {
    return value;
  }
  if (typeof value === "string") {
    return redactText(value);
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "bigint") {
    return value.toString();
  }
  if (typeof value === "symbol" || typeof value === "function") {
    return "[Unserializable]";
  }
  if (isBinaryValue(value)) {
    return `[Binary ${binaryLength(value)} bytes]`;
  }
  if (depth >= maxDepth) {
    return "[MaxDepth]";
  }
  const activeSeen = seen ?? /* @__PURE__ */ new WeakSet();
  if (activeSeen.has(value)) {
    return "[Circular]";
  }
  activeSeen.add(value);
  try {
    if (value instanceof Date) {
      return value.toISOString();
    }
    if (value instanceof RegExp) {
      return String(value);
    }
    if (value instanceof Error) {
      return {
        name: value.name,
        message: redactText(value.message ?? "")
      };
    }
    if (Array.isArray(value)) {
      return value.map((item) => sanitizeValue(item, options, depth + 1, activeSeen));
    }
    if (value instanceof Map) {
      const out = {};
      for (const [key, item] of value.entries()) {
        const keyName = redactKeys && SENSITIVE_KEY.test(String(key)) ? REDACTED_VALUE : String(key);
        out[keyName] = sanitizeValue(item, options, depth + 1, activeSeen);
      }
      return out;
    }
    if (value instanceof Set) {
      return [...value.values()].map((item) => sanitizeValue(item, options, depth + 1, activeSeen));
    }
    if (typeof value === "object") {
      const out = {};
      for (const key of Object.keys(value)) {
        if (redactKeys && SENSITIVE_KEY.test(key)) {
          out[key] = REDACTED_VALUE;
        } else {
          out[key] = sanitizeValue(value[key], options, depth + 1, activeSeen);
        }
      }
      return out;
    }
    return redactText(String(value));
  } finally {
    activeSeen.delete(value);
  }
};
var sanitizeErrorInfo = (info) => {
  const result = {
    code: info.code,
    message: redactText(info.message),
    origin: info.origin
  };
  if (info.data !== void 0) {
    result.data = sanitizeValue(info.data, { redactKeys: true, maxDepth: 4 });
  }
  return result;
};
var emitQrpcLog = (logger, level, message, fields) => {
  if (!logger) {
    return;
  }
  try {
    logger({
      level,
      message: redactText(message),
      fields: fields ? sanitizeValue(fields, { redactKeys: true, maxDepth: 5 }) : void 0
    });
  } catch (e) {
  }
};

// src/remote-channel/dispatch.ts
var rpcErrorResponse = (e, errMsg = "Error occours when handling request data.") => {
  if (e instanceof QrpcError) {
    return { isErr: true, error: sanitizeErrorInfo(e.toInfo()) };
  }
  return {
    isErr: true,
    error: sanitizeErrorInfo({
      code: QrpcErrorCode.INTERNAL_ERROR,
      message: errMsg,
      origin: "remote",
      data: serializationError(e, { includeStack: false })
    })
  };
};
var safeError = (code, message) => ({
  isErr: true,
  error: { code, message, origin: "remote" }
});
var policyErrorResponse = (e, label) => {
  if (e instanceof QrpcError) {
    const error = sanitizeErrorInfo({
      code: e.code,
      message: e.message,
      origin: "remote"
    });
    return { isErr: true, error };
  }
  const message = label === "resolveContext" ? "Failed to build call context." : label === "beforeCall" ? "Call authorization failed." : "Policy evaluation failed.";
  return safeError(QrpcErrorCode.INTERNAL_ERROR, message);
};
var emitMetric = emitQrpcMetric;
var buildOutcome = (response, call, started, rejectedByPolicy) => {
  let status = "ok";
  if (rejectedByPolicy) {
    status = "rejected";
  } else if (response.isErr) {
    status = response.error?.code === QrpcErrorCode.CANCELLED ? "cancelled" : "failed";
  }
  return {
    status,
    replayed: isCallReplayed(call),
    durationMs: Math.max(0, Date.now() - started),
    code: response.error?.code
  };
};
var dispatchCall = async (qrpcServer, request, options = {}) => {
  let policyValidation;
  try {
    policyValidation = validatePolicyOptions(options, qrpcServer);
  } catch (e) {
    return safeError(QrpcErrorCode.INTERNAL_ERROR, "Invalid policy configuration.");
  }
  const policyEnabled = policyValidation.enabled;
  const policyTimeoutMs = policyValidation.timeoutMs;
  const afterCallTimeoutMs = policyValidation.afterCallTimeoutMs;
  const maxAuditQueue = policyValidation.maxAuditQueue;
  const kind = options.kind ?? "call";
  const args = Object.freeze([...request.args ?? []]);
  const started = Date.now();
  const call = {
    requestId: request.id,
    service: request.additionID,
    method: request.method,
    transport: options.transport ?? "unknown",
    taskId: options.taskId,
    idempotencyKey: options.idempotencyKey,
    deadline: options.deadline,
    signal: options.signal,
    meta: options.meta,
    user: options.user,
    startedAt: started,
    kind,
    args
  };
  let response;
  let route;
  let routeResolved = false;
  let enteredBeforeCall = false;
  let rejectedByPolicy = false;
  let contextSnapshot;
  let beforeCallView;
  try {
    qrpcServer.checkRequestType(request);
    const resolver = qrpcServer.resolveRoute;
    if (resolver) {
      route = await resolver.call(qrpcServer, request);
      routeResolved = true;
      if (!route.found) {
        response = safeError(
          QrpcErrorCode.SERVICE_NOT_FOUND,
          `No service registered for additionID '${request.additionID}'.`
        );
      } else if (!route.callable) {
        response = safeError(QrpcErrorCode.METHOD_NOT_FOUND, "No specified Method.");
      } else {
        call.service = route.service;
        call.method = route.method;
      }
    } else if (policyEnabled) {
      response = safeError(QrpcErrorCode.INTERNAL_ERROR, "Policy route resolver unavailable.");
    } else {
      route = {
        service: request.additionID,
        method: request.method,
        found: true,
        callable: true
      };
    }
    const taskRequested = options.idempotencyKey !== void 0 || options.taskId !== void 0 || options.meta?.task === true;
    const isTaskServiceRoute = !!route?.found && route.service === QRPC_TASK_SERVICE;
    if (!response && isTaskServiceRoute && taskRequested) {
      response = safeError(
        QrpcErrorCode.INVALID_REQUEST,
        "Task management calls cannot create nested tasks."
      );
    }
    if (!response && policyEnabled) {
      const policy = options.policy;
      const input = options.policyInput !== void 0 ? options.policyInput : {
        transport: call.transport,
        request,
        extra: options.extra,
        kind
      };
      try {
        const resolved = await runPolicyHook(
          "resolveContext",
          policyTimeoutMs,
          () => policy.resolveContext(input)
        );
        if (resolved === null || resolved === void 0) {
          throw new QrpcError({
            code: QrpcErrorCode.UNAUTHORIZED,
            message: "Unauthorized.",
            origin: "remote"
          });
        }
        contextSnapshot = snapshotContext(resolved);
        call.context = contextSnapshot;
        if (policy.mapLegacyUser) {
          call.user = await runPolicyHook(
            "resolveContext",
            policyTimeoutMs,
            () => policy.mapLegacyUser(contextSnapshot)
          );
        } else {
          call.user = void 0;
        }
        setCallPolicyRuntime(call, {
          taskPolicy: options.taskPolicy,
          timeoutMs: policyTimeoutMs
        });
        beforeCallView = buildPolicyCall(call, contextSnapshot, kind, args);
      } catch (e) {
        response = policyErrorResponse(e, "resolveContext");
        emitQrpcLog(options.logger, "warn", "Call context resolution failed.", {
          transport: call.transport,
          service: route?.service ?? "unknown",
          method: route?.method ?? "unknown",
          requestId: call.requestId,
          code: response.error?.code
        });
      }
    }
    if (!response && policyEnabled && beforeCallView) {
      enteredBeforeCall = true;
      try {
        await runPolicyHook(
          "beforeCall",
          policyTimeoutMs,
          () => options.policy.beforeCall(beforeCallView)
        );
      } catch (e) {
        rejectedByPolicy = true;
        response = policyErrorResponse(e, "beforeCall");
        emitQrpcLog(options.logger, "warn", "Call authorization failed.", {
          transport: call.transport,
          service: call.service,
          method: call.method,
          requestId: call.requestId,
          code: response.error?.code
        });
      }
    }
    if (!response) {
      const execute = async () => {
        try {
          return await qrpcServer.parseMethod(
            request,
            ...options.extra ?? [],
            markCallContext(call)
          );
        } catch (e) {
          return rpcErrorResponse(e);
        }
      };
      const useTask = kind === "call" && !isTaskServiceRoute && !!options.taskRegistry && taskRequested;
      try {
        response = useTask ? await options.taskRegistry.execute(request, call, execute) : await execute();
      } catch (e) {
        response = rpcErrorResponse(e);
      }
      if (call.taskId !== void 0) {
        response.taskId = call.taskId;
      }
    }
  } catch (e) {
    response = rpcErrorResponse(e);
  }
  if (!response) {
    response = safeError(QrpcErrorCode.INTERNAL_ERROR, "Error occours when handling request data.");
  }
  const finalCall = call;
  if (contextSnapshot !== void 0 && finalCall.context === void 0) {
    finalCall.context = contextSnapshot;
  }
  if (enteredBeforeCall && policyEnabled && options.policy?.afterCall) {
    const outcome = buildOutcome(response, finalCall, started, rejectedByPolicy);
    const view = buildPolicyCall(
      finalCall,
      contextSnapshot ?? finalCall.context,
      kind,
      args
    );
    const queued = enqueueAuditHook(
      options.policy,
      maxAuditQueue,
      async () => {
        await options.policy.afterCall(view, outcome);
      }
    );
    if (!queued.accepted) {
      emitQrpcLog(options.logger, "warn", "Audit hook dropped because the queue is full.", {
        transport: finalCall.transport,
        service: finalCall.service,
        method: finalCall.method,
        requestId: finalCall.requestId
      });
      emitMetric(options.metrics, {
        name: QrpcMetricName.AUDIT_DROPPED_TOTAL,
        type: "counter",
        value: 1,
        labels: { transport: finalCall.transport },
        timestamp: Date.now()
      });
    } else {
      try {
        await runPolicyHook(
          "afterCall",
          afterCallTimeoutMs,
          () => queued.promise
        );
      } catch (e) {
        emitQrpcLog(options.logger, "warn", "Audit hook failed or timed out.", {
          transport: finalCall.transport,
          service: finalCall.service,
          method: finalCall.method,
          requestId: finalCall.requestId
        });
        emitMetric(options.metrics, {
          name: QrpcMetricName.AUDIT_FAILURES_TOTAL,
          type: "counter",
          value: 1,
          labels: { transport: finalCall.transport },
          timestamp: Date.now()
        });
      }
    }
  }
  if (response.isErr && response.error) {
    response.error = sanitizeErrorInfo(response.error);
  }
  if (options.metrics) {
    const routeUsable = routeResolved && !!route?.found && !!route?.callable;
    const labels = {
      transport: finalCall.transport,
      service: routeUsable ? route.service : "unknown",
      method: routeUsable ? route.method : "unknown"
    };
    const now = Date.now();
    emitMetric(options.metrics, {
      name: QrpcMetricName.CALL_TOTAL,
      type: "counter",
      value: 1,
      labels,
      timestamp: started
    });
    emitMetric(options.metrics, {
      name: QrpcMetricName.CALL_DURATION_MS,
      type: "histogram",
      value: now - started,
      labels,
      timestamp: now
    });
    if (response.isErr) {
      emitMetric(options.metrics, {
        name: QrpcMetricName.CALL_ERRORS_TOTAL,
        type: "counter",
        value: 1,
        labels: {
          ...labels,
          code: String(response.error?.code ?? ""),
          origin: ["local", "remote", "transport", "protocol"].includes(response.error?.origin ?? "") ? response.error.origin : "unknown"
        },
        timestamp: now
      });
    }
  }
  return response;
};
var dispatchRequest = async (qrpcServer, request, ...context) => {
  return dispatchCall(qrpcServer, request, { extra: context });
};

// src/remote-channel/qrpcParser.ts
import { Readable } from "stream";
import bodyParser from "body-parser";
import asyncHandler from "express-async-handler";
import multer from "multer";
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
var runMethods = async (qrpcServer, req, res, rpcReq, dispatchOptions) => {
  const headers = req.headers ?? {};
  const idempotencyKey = headers["x-qrpc-idempotency-key"];
  const taskId = headers["x-qrpc-task-id"];
  const deadlineHeader = headers["x-qrpc-deadline"];
  const metaHeader = headers["x-qrpc-meta"];
  let meta;
  if (metaHeader) {
    try {
      meta = JSON.parse(String(metaHeader));
    } catch (e) {
      meta = void 0;
    }
  }
  const policyInput = {
    transport: "http",
    req,
    res,
    request: rpcReq
  };
  const response = await dispatchCall(qrpcServer, rpcReq, {
    transport: "http",
    extra: [req, res],
    idempotencyKey: idempotencyKey ? String(idempotencyKey) : void 0,
    taskId: taskId ? String(taskId) : void 0,
    deadline: deadlineHeader ? Number(deadlineHeader) : void 0,
    meta,
    taskRegistry: dispatchOptions?.taskRegistry,
    metrics: dispatchOptions?.metrics,
    policy: dispatchOptions?.policy,
    taskPolicy: dispatchOptions?.taskPolicy,
    policyMode: dispatchOptions?.policyMode,
    policyTimeoutMs: dispatchOptions?.policyTimeoutMs,
    afterCallTimeoutMs: dispatchOptions?.afterCallTimeoutMs,
    maxAuditQueue: dispatchOptions?.maxAuditQueue,
    logger: dispatchOptions?.logger,
    policyInput
  });
  await respond(res, response);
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
  static rpc(qrpcServer, bodyParserOptions, multerOptions, dispatchOptions) {
    validatePolicyOptions(dispatchOptions ?? {}, qrpcServer);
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
        await runMethods(qrpcServer, req, res, rpcReq, dispatchOptions);
      })
    ];
  }
  static rpcJson(qrpcServer, bodyParserOptions, dispatchOptions) {
    validatePolicyOptions(dispatchOptions ?? {}, qrpcServer);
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
        await runMethods(qrpcServer, req, res, rpcReq, dispatchOptions);
      })
    ];
  }
  static rpcMultipart(qrpcServer, multerOptions, dispatchOptions) {
    validatePolicyOptions(dispatchOptions ?? {}, qrpcServer);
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
        await runMethods(qrpcServer, req, res, rpcReq, dispatchOptions);
      })
    ];
  }
};

// src/remote-channel/httpServer.ts
var HttpServerTransport = class {
  constructor(qrpcServer, options = {}) {
    this.type = "http";
    this.supportsServerPush = false;
    this.middleware = QrpcParser.rpc(qrpcServer, options.bodyParserOptions, options.multerOptions, options.dispatchOptions);
  }
  close(callback) {
    callback?.();
  }
};

// src/remote-channel/wsServer.ts
import { WebSocketServer, WebSocket as WebSocket2 } from "ws";
var cancelStatusForResponse = (response) => {
  if (!response.isErr) {
    return "completed";
  }
  if (response.error?.code === QrpcErrorCode.TASK_STATE_UNKNOWN) {
    return "unknown";
  }
  return "cancelled";
};
var WsConnection = class {
  constructor(socket, req, pushTimeout, maxPendingPushes, streamLimits) {
    this.socket = socket;
    this.req = req;
    this.pushTimeout = pushTimeout;
    this.maxPendingPushes = maxPendingPushes;
    this.streamLimits = streamLimits;
    this.id = getUniqueID();
    this.alive = true;
    this.inflight = /* @__PURE__ */ new Map();
    this.pendingCallIds = /* @__PURE__ */ new Set();
    this.notifyInFlight = 0;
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
  notify(method, args = [], additionID = "server") {
    return this.send({
      v: QRPC_PROTOCOL_VERSION,
      type: "notify",
      service: additionID,
      method,
      args
    });
  }
  releaseStream(state) {
    if (state.released) {
      return;
    }
    state.released = true;
    if (state.idleTimer !== void 0) {
      clearTimeout(state.idleTimer);
      state.idleTimer = void 0;
    }
    this.streamLimits?.release();
  }
  closeStreamState(id, state) {
    if (state.closed) {
      return;
    }
    state.closed = true;
    this.streams.delete(id);
    this.releaseStream(state);
  }
  resetStreamIdleTimer(id, state, seqRef) {
    if (!this.streamLimits || this.streamLimits.idleTimeoutMs <= 0) {
      return;
    }
    if (state.idleTimer !== void 0) {
      clearTimeout(state.idleTimer);
    }
    state.idleTimer = setTimeout(() => {
      if (state.closed) {
        return;
      }
      const error = {
        code: QrpcErrorCode.TIMEOUT,
        message: "Stream idle timeout.",
        origin: "transport"
      };
      this.closeStreamState(id, state);
      void this.send({
        v: QRPC_PROTOCOL_VERSION,
        type: "stream-end",
        id,
        seq: seqRef.value,
        error
      }).catch(() => void 0);
    }, this.streamLimits.idleTimeoutMs);
    if (typeof state.idleTimer.unref === "function") {
      state.idleTimer.unref();
    }
  }
  openStream(meta) {
    const limits = this.streamLimits;
    if (limits) {
      if (limits.maxStreams > 0 && this.streams.size >= limits.maxStreams) {
        limits.onReject?.("max_streams_connection");
        throw new QrpcError({
          code: QrpcErrorCode.OVERLOADED,
          message: "Too many active streams on this connection.",
          origin: "transport"
        });
      }
      if (!limits.acquire()) {
        limits.onReject?.("max_streams_process");
        throw new QrpcError({
          code: QrpcErrorCode.OVERLOADED,
          message: "Too many active streams.",
          origin: "transport"
        });
      }
    }
    const id = `stream_${getUniqueID()}`;
    let seq = 0;
    const seqRef = { value: 0 };
    const state = { closed: false, released: false, bufferedBytes: 0 };
    this.streams.set(id, state);
    this.resetStreamIdleTimer(id, state, seqRef);
    void this.send({
      v: QRPC_PROTOCOL_VERSION,
      type: "stream-open",
      id,
      meta
    }).catch(() => {
      this.closeStreamState(id, state);
    });
    return {
      id,
      write: async (data) => {
        if (state.closed) {
          return;
        }
        const bytes = estimateTaskResultBytes(data);
        const maxBuffered = limits?.maxBufferedBytes ?? 0;
        if (maxBuffered > 0 && state.bufferedBytes + bytes > maxBuffered) {
          const error = {
            code: QrpcErrorCode.OVERLOADED,
            message: "Stream buffer limit exceeded.",
            origin: "transport"
          };
          this.closeStreamState(id, state);
          limits?.onReject?.("max_stream_buffer");
          await this.send({
            v: QRPC_PROTOCOL_VERSION,
            type: "stream-end",
            id,
            seq: seqRef.value,
            error
          }).catch(() => void 0);
          throw new QrpcError({
            code: QrpcErrorCode.OVERLOADED,
            message: "Stream buffer limit exceeded.",
            origin: "transport"
          });
        }
        state.bufferedBytes += bytes;
        this.resetStreamIdleTimer(id, state, seqRef);
        const currentSeq = seq++;
        seqRef.value = seq;
        try {
          await this.send({
            v: QRPC_PROTOCOL_VERSION,
            type: "stream-data",
            id,
            seq: currentSeq,
            data
          });
        } finally {
          state.bufferedBytes = Math.max(0, state.bufferedBytes - bytes);
          if (!state.closed) {
            this.resetStreamIdleTimer(id, state, seqRef);
          }
        }
      },
      end: async (error) => {
        if (state.closed) {
          return;
        }
        this.closeStreamState(id, state);
        await this.send({
          v: QRPC_PROTOCOL_VERSION,
          type: "stream-end",
          id,
          seq: seqRef.value,
          error
        });
      }
    };
  }
  handleStreamCancel(id) {
    const state = this.streams.get(id);
    if (state) {
      this.closeStreamState(id, state);
    }
  }
  get pendingCount() {
    return this.pending.size;
  }
  get streamCount() {
    return this.streams.size;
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
    for (const [id, state] of this.streams) {
      this.closeStreamState(id, state);
    }
    this.streams.clear();
    for (const inflight of this.inflight.values()) {
      if (!inflight.controller.signal.aborted) {
        inflight.controller.abort();
      }
    }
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
    if (this.socket.readyState !== WebSocket2.OPEN) {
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
    this.callQueue = [];
    this.queuedCallBytes = 0;
    this.queuedByConnection = /* @__PURE__ */ new Map();
    this.activeOperations = 0;
    this.activeStreams = 0;
    validatePolicyOptions(options, qrpcServer);
    this.createContext = options.createContext;
    this.verifyClient = options.verifyClient;
    this.allowedOrigins = options.allowedOrigins;
    this.pushTimeout = options.pushTimeout ?? 3e4;
    this.maxPendingPushes = options.maxPendingPushes ?? 1024;
    this.maxConcurrentCalls = options.maxConcurrentCalls ?? 32;
    this.maxProcessConcurrentCalls = options.maxProcessConcurrentCalls ?? 1024;
    this.maxQueuedCalls = options.maxQueuedCalls ?? 64;
    this.maxQueuedBytes = options.maxQueuedBytes ?? 4 * 1024 * 1024;
    this.maxProcessQueuedCalls = options.maxProcessQueuedCalls ?? 512;
    this.maxProcessQueuedBytes = options.maxProcessQueuedBytes ?? 16 * 1024 * 1024;
    this.maxStreamsPerConnection = options.maxStreamsPerConnection ?? 16;
    this.maxProcessStreams = options.maxProcessStreams ?? 256;
    this.maxStreamBufferedBytes = options.maxStreamBufferedBytes ?? 1024 * 1024;
    this.streamIdleTimeoutMs = options.streamIdleTimeoutMs ?? 3e4;
    for (const [name, value] of [
      ["maxConcurrentCalls", this.maxConcurrentCalls],
      ["maxProcessConcurrentCalls", this.maxProcessConcurrentCalls],
      ["maxQueuedCalls", this.maxQueuedCalls],
      ["maxQueuedBytes", this.maxQueuedBytes],
      ["maxProcessQueuedCalls", this.maxProcessQueuedCalls],
      ["maxProcessQueuedBytes", this.maxProcessQueuedBytes],
      ["maxStreamsPerConnection", this.maxStreamsPerConnection],
      ["maxProcessStreams", this.maxProcessStreams],
      ["maxStreamBufferedBytes", this.maxStreamBufferedBytes],
      ["streamIdleTimeoutMs", this.streamIdleTimeoutMs]
    ]) {
      if (!Number.isFinite(value) || value < 0) {
        throw new Error(`${name} must be a non-negative finite number.`);
      }
    }
    this.heartbeatInterval = options.heartbeatInterval ?? 0;
    this.taskRegistry = options.taskRegistry;
    this.metrics = options.metrics;
    this.policy = options.policy;
    this.taskPolicy = options.taskPolicy;
    this.policyMode = options.policyMode;
    this.policyTimeoutMs = options.policyTimeoutMs;
    this.afterCallTimeoutMs = options.afterCallTimeoutMs;
    this.maxAuditQueue = options.maxAuditQueue;
    this.logger = options.logger;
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
  /** Send a one-way notification to a single connected client. */
  notify(connectionId, method, args = [], additionID) {
    const connection = this.connections.get(connectionId);
    if (!connection) {
      return Promise.reject(new Error(`Unknown connection '${connectionId}'.`));
    }
    return connection.notify(method, args, additionID);
  }
  /** Send a one-way notification to every connected client. */
  async broadcastNotify(method, args = [], additionID) {
    await Promise.allSettled(
      [...this.connections.values()].map((connection) => connection.notify(method, args, additionID))
    );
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
  getStats() {
    let inflight = 0;
    let pendingPushes = 0;
    let streams = 0;
    for (const connection of this.connections.values()) {
      inflight += connection.inflight.size;
      pendingPushes += connection.pendingCount;
      streams += connection.streamCount;
    }
    return {
      connections: this.connections.size,
      inflight,
      pendingPushes,
      streams
    };
  }
  emitConnectionGauge() {
    emitQrpcMetric(this.metrics, {
      name: QrpcMetricName.CONNECTIONS,
      type: "gauge",
      value: this.connections.size,
      labels: { transport: "websocket" },
      timestamp: Date.now()
    });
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
    const connection = new WsConnection(socket, req, this.pushTimeout, this.maxPendingPushes, {
      maxStreams: this.maxStreamsPerConnection,
      maxBufferedBytes: this.maxStreamBufferedBytes,
      idleTimeoutMs: this.streamIdleTimeoutMs,
      acquire: () => {
        if (this.maxProcessStreams > 0 && this.activeStreams >= this.maxProcessStreams) {
          return false;
        }
        this.activeStreams++;
        return true;
      },
      release: () => {
        this.activeStreams = Math.max(0, this.activeStreams - 1);
      },
      onReject: (reason) => {
        emitQrpcMetric(this.metrics, {
          name: QrpcMetricName.STREAM_REJECTED_TOTAL,
          type: "counter",
          value: 1,
          labels: { transport: "websocket", reason },
          timestamp: Date.now()
        });
        emitQrpcLog(this.logger, "warn", "Stream request rejected.", {
          transport: "websocket",
          reason
        });
      }
    });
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
    emitQrpcMetric(this.metrics, {
      name: QrpcMetricName.CONNECTIONS_TOTAL,
      type: "counter",
      value: 1,
      labels: { transport: "websocket" },
      timestamp: Date.now()
    });
    this.emitConnectionGauge();
    socket.on("message", (data) => {
      void this.handleMessage(connection, data).catch(() => {
      });
    });
    socket.on("error", () => {
      this.connections.delete(connection.id);
      this.removeQueuedForConnection(connection);
      this.emitConnectionGauge();
      connection.rejectAll(new QrpcError({
        code: QrpcErrorCode.CONNECTION_CLOSED,
        message: "Connection error.",
        origin: "transport"
      }));
    });
    socket.on("close", () => {
      this.connections.delete(connection.id);
      this.removeQueuedForConnection(connection);
      this.emitConnectionGauge();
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
    let frameBytes = 0;
    try {
      const bytes = await toUint8Array(data);
      frameBytes = bytes.byteLength;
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
        await this.handleCall(connection, message, frameBytes);
        return;
      case "notify":
        this.handleNotify(connection, message, frameBytes);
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
  canStartOperation(connection) {
    if (this.maxConcurrentCalls > 0 && connection.inflight.size + connection.notifyInFlight >= this.maxConcurrentCalls) {
      return false;
    }
    if (this.maxProcessConcurrentCalls > 0 && this.activeOperations >= this.maxProcessConcurrentCalls) {
      return false;
    }
    return true;
  }
  emitOverloaded(connection, message, kind, reason) {
    const metricName = kind === "notify" ? QrpcMetricName.NOTIFY_REJECTED_TOTAL : QrpcMetricName.OVERLOADED_REJECTED_TOTAL;
    emitQrpcMetric(this.metrics, {
      name: metricName,
      type: "counter",
      value: 1,
      labels: { transport: "websocket", kind, reason },
      timestamp: Date.now()
    });
    emitQrpcLog(this.logger, "warn", "Inbound request rejected due to resource limits.", {
      transport: "websocket",
      connectionId: connection.id,
      requestId: message.id,
      method: message.method,
      kind,
      reason
    });
  }
  removeQueuedCall(connection, id) {
    const index = this.callQueue.findIndex((item) => item.connection === connection && item.message.id === id);
    if (index < 0) {
      return false;
    }
    const [removed] = this.callQueue.splice(index, 1);
    this.queuedCallBytes = Math.max(0, this.queuedCallBytes - removed.bytes);
    const counters = this.queuedByConnection.get(connection);
    if (counters) {
      counters.count = Math.max(0, counters.count - 1);
      counters.bytes = Math.max(0, counters.bytes - removed.bytes);
      if (counters.count === 0) {
        this.queuedByConnection.delete(connection);
      }
    }
    connection.pendingCallIds.delete(id);
    return true;
  }
  removeQueuedForConnection(connection) {
    for (let i = this.callQueue.length - 1; i >= 0; i--) {
      if (this.callQueue[i].connection === connection) {
        const [removed] = this.callQueue.splice(i, 1);
        this.queuedCallBytes = Math.max(0, this.queuedCallBytes - removed.bytes);
        connection.pendingCallIds.delete(removed.message.id);
      }
    }
    this.queuedByConnection.delete(connection);
  }
  dequeueQueuedCall(connection, bytes) {
    this.queuedCallBytes = Math.max(0, this.queuedCallBytes - bytes);
    const counters = this.queuedByConnection.get(connection);
    if (counters) {
      counters.count = Math.max(0, counters.count - 1);
      counters.bytes = Math.max(0, counters.bytes - bytes);
      if (counters.count === 0) {
        this.queuedByConnection.delete(connection);
      }
    }
  }
  drainCallQueue() {
    while (this.callQueue.length > 0) {
      const next = this.callQueue[0];
      if (next.connection.socket.readyState !== WebSocket2.OPEN || !this.canStartOperation(next.connection)) {
        break;
      }
      this.callQueue.shift();
      this.dequeueQueuedCall(next.connection, next.bytes);
      void this.startCall(next.connection, next.message).catch(() => void 0);
    }
  }
  async handleCall(connection, message, frameBytes = 0) {
    if (connection.pendingCallIds.has(message.id) || connection.inflight.has(message.id)) {
      await connection.sendResult(message.id, {
        isErr: true,
        error: {
          code: QrpcErrorCode.DUPLICATE_REQUEST_ID,
          message: `Duplicate request id '${message.id}'.`,
          origin: "remote"
        }
      });
      return;
    }
    if (this.canStartOperation(connection)) {
      connection.pendingCallIds.add(message.id);
      await this.startCall(connection, message);
      return;
    }
    const counters = this.queuedByConnection.get(connection) ?? { count: 0, bytes: 0 };
    const exceedsQueue = this.maxQueuedCalls > 0 && counters.count >= this.maxQueuedCalls || this.maxQueuedBytes > 0 && counters.bytes + frameBytes > this.maxQueuedBytes || this.maxProcessQueuedCalls > 0 && this.callQueue.length >= this.maxProcessQueuedCalls || this.maxProcessQueuedBytes > 0 && this.queuedCallBytes + frameBytes > this.maxProcessQueuedBytes;
    if (exceedsQueue) {
      this.emitOverloaded(connection, message, "call", "queue_full");
      await connection.sendResult(message.id, {
        isErr: true,
        error: {
          code: QrpcErrorCode.OVERLOADED,
          message: "Server is overloaded; call queue is full.",
          origin: "remote"
        }
      });
      return;
    }
    counters.count++;
    counters.bytes += frameBytes;
    this.queuedByConnection.set(connection, counters);
    this.callQueue.push({ connection, message, bytes: frameBytes });
    this.queuedCallBytes += frameBytes;
    connection.pendingCallIds.add(message.id);
  }
  async startCall(connection, message) {
    this.activeOperations++;
    const controller = new AbortController();
    const supportsCancelling = Array.isArray(message.capabilities) && message.capabilities.includes(QRPC_CANCEL_CANCELLING_CAPABILITY);
    const entry = {
      controller,
      supportsCancelling,
      cancelRequested: false
    };
    connection.inflight.set(message.id, entry);
    const request = {
      mjRPCClient: "2.0",
      method: message.method,
      args: message.args ?? [],
      additionID: message.service ?? "default",
      id: message.id
    };
    const policyInput = {
      transport: "websocket",
      socket: connection.socket,
      req: connection.req,
      connection,
      connectionContext: connection.context,
      request,
      kind: "call"
    };
    try {
      const response = await dispatchCall(this.qrpcServer, request, {
        transport: "websocket",
        extra: [connection.context, connection, { signal: controller.signal, meta: message.meta }],
        signal: controller.signal,
        taskId: message.meta?.taskId,
        idempotencyKey: message.meta?.idempotencyKey,
        deadline: message.meta?.deadline,
        meta: message.meta,
        taskRegistry: this.taskRegistry,
        metrics: this.metrics,
        policy: this.policy,
        taskPolicy: this.taskPolicy,
        policyMode: this.policyMode,
        policyTimeoutMs: this.policyTimeoutMs,
        afterCallTimeoutMs: this.afterCallTimeoutMs,
        maxAuditQueue: this.maxAuditQueue,
        logger: this.logger,
        kind: "call",
        policyInput
      });
      if (entry.cancelRequested) {
        const finalStatus = cancelStatusForResponse(response);
        entry.finalCancelStatus = finalStatus;
        entry.finalResult = response.isErr ? void 0 : response.remoteReturned;
        entry.finalError = response.error;
        if (entry.supportsCancelling) {
          try {
            await connection.sendRaw({
              v: QRPC_PROTOCOL_VERSION,
              type: "cancel-ack",
              id: message.id,
              status: finalStatus,
              result: entry.finalResult,
              error: entry.finalError
            });
          } catch (e) {
          }
        }
      }
      try {
        await connection.sendResult(message.id, response);
      } catch (e) {
      }
    } finally {
      connection.inflight.delete(message.id);
      connection.pendingCallIds.delete(message.id);
      this.activeOperations = Math.max(0, this.activeOperations - 1);
      this.drainCallQueue();
    }
  }
  handleNotify(connection, message, frameBytes = 0) {
    if (!this.canStartOperation(connection)) {
      this.emitOverloaded(connection, message, "notify", "concurrency_full");
      return;
    }
    connection.notifyInFlight++;
    this.activeOperations++;
    const request = {
      mjRPCClient: "2.0",
      method: message.method,
      args: message.args ?? [],
      additionID: message.service ?? "default",
      id: `notify_${getUniqueID()}`
    };
    const policyInput = {
      transport: "websocket",
      socket: connection.socket,
      req: connection.req,
      connection,
      connectionContext: connection.context,
      request,
      kind: "notify"
    };
    void dispatchCall(this.qrpcServer, request, {
      transport: "websocket",
      extra: [connection.context, connection, { meta: message.meta, notify: true }],
      meta: message.meta,
      metrics: this.metrics,
      policy: this.policy,
      taskPolicy: this.taskPolicy,
      policyMode: this.policyMode,
      policyTimeoutMs: this.policyTimeoutMs,
      afterCallTimeoutMs: this.afterCallTimeoutMs,
      maxAuditQueue: this.maxAuditQueue,
      logger: this.logger,
      kind: "notify",
      policyInput
    }).catch(() => void 0).finally(() => {
      connection.notifyInFlight = Math.max(0, connection.notifyInFlight - 1);
      this.activeOperations = Math.max(0, this.activeOperations - 1);
      this.drainCallQueue();
    });
  }
  async handleCancel(connection, message) {
    const entry = connection.inflight.get(message.id);
    if (!entry) {
      if (this.removeQueuedCall(connection, message.id)) {
        await connection.sendRaw({
          v: QRPC_PROTOCOL_VERSION,
          type: "cancel-ack",
          id: message.id,
          status: "cancelled"
        });
        return;
      }
      await connection.sendRaw({
        v: QRPC_PROTOCOL_VERSION,
        type: "cancel-ack",
        id: message.id,
        status: "unknown"
      });
      return;
    }
    if (entry.cancelRequested) {
      const status = entry.finalCancelStatus ?? (entry.supportsCancelling ? "cancelling" : "running");
      await connection.sendRaw({
        v: QRPC_PROTOCOL_VERSION,
        type: "cancel-ack",
        id: message.id,
        status,
        result: entry.finalCancelStatus === "completed" ? entry.finalResult : void 0,
        error: entry.finalError
      });
      return;
    }
    entry.cancelRequested = true;
    if (!entry.controller.signal.aborted) {
      entry.controller.abort();
    }
    await connection.sendRaw({
      v: QRPC_PROTOCOL_VERSION,
      type: "cancel-ack",
      id: message.id,
      status: entry.supportsCancelling ? "cancelling" : "running"
    });
  }
};

// src/transport-client.ts
function createClientTransport(options) {
  if (options.type === "websocket") {
    return new WebSocketChannel(options.url, options);
  }
  return new FetchChannel(options.url, options);
}

// src/transport-server.ts
function createServerTransport(qrpcServer, options) {
  if (options.type === "websocket") {
    return new QrpcWsServer(qrpcServer, options);
  }
  return new HttpServerTransport(qrpcServer, options);
}
export {
  binaryCodec_exports as BinaryCodec,
  local_channel_exports as ClientChannel,
  FetchChannel,
  HttpServerTransport,
  InMemoryTaskStore,
  QRPC_TASK_SERVICE,
  QrpcClientFactory,
  QrpcError,
  QrpcErrorCode,
  QrpcMetricName,
  QrpcMetricsRegistry,
  QrpcParser,
  QrpcServiceRegistry,
  QrpcTaskRegistry,
  QrpcTaskService,
  QrpcTaskUnknownError,
  QrpcWsServer,
  Qrpclient,
  remote_channel_exports as RemoteChannel,
  SequentialTaskIdGenerator,
  qRPCServer as Server,
  TASK_DIGEST_VERSION,
  WebSocketChannel,
  wsFrame_exports as WsFrame,
  canonicalizeTaskArgs,
  QrpcClientFactory as clientFactory,
  computeTaskDigest,
  createClientTransport,
  createServerTransport,
  dispatchCall,
  dispatchRequest,
  emitQrpcLog,
  emitQrpcMetric,
  estimateTaskResultBytes,
  getPolicyAuditQueueStats,
  getRpcCallContext,
  getRpcContext,
  httpStatusForError,
  qRPCServer,
  redactText,
  rpcErrorResponse,
  sanitizeValue,
  taskDigestsEqual,
  validatePolicyOptions
};
//# sourceMappingURL=core.mjs.map
