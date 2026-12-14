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

// src/utils/serializationError.ts
var isError = (e) => {
  return e instanceof Error || !!e && typeof e.message === "string" && typeof e.stack === "string";
};
var defaultIncludeStack = () => {
  try {
    return !(typeof process !== "undefined" && process.env && false);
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

// src/utils/random-id.ts
var counter = 0;
var instanceId = Math.random().toString(36).slice(2, 10) || "inst";
var MAX_COUNTER = 2147483647;
var getUniqueID = () => {
  counter = counter >= MAX_COUNTER ? 1 : counter + 1;
  return `${Date.now().toString(36)}-${counter.toString(36)}-${instanceId}`;
};

// src/local.ts
var Qrpclient = class {
  constructor(rpcChannel) {
    this.rpcClientVersion = "0.1b";
    this.rpcChannel = rpcChannel;
  }
  async remoteCall(method, args, additionID) {
    const reqData = {
      mjRPCClient: this.rpcClientVersion,
      method,
      args,
      additionID,
      id: getUniqueID()
    };
    let data;
    try {
      data = await this.rpcChannel.send(reqData);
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
      request: reqData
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
  }
  /**
   * Strongly typed variant of {@link load}: methods are mapped to async
   * functions and non-function properties are excluded.
   */
  loadRemote() {
    return this.load();
  }
  load() {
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
          const res = await this.client.remoteCall(props, args, this.additionID);
          if (!res.isErr) {
            return res.data;
          }
          const info = res.remote?.error ?? res.local.error ?? {
            code: QrpcErrorCode.INTERNAL_ERROR,
            message: "unexpect error.",
            origin: "local"
          };
          throw new QrpcError(info, res.request.id);
        };
        methodCache.set(props, method);
        return method;
      }
    });
  }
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
  async send(req) {
    const fetchImpl = this.fetchImpl ?? (typeof fetch !== "undefined" ? fetch : void 0);
    if (!fetchImpl) {
      throw new Error("FetchChannel requires a global fetch implementation (Node 18+ or a modern browser), or one passed via options.fetch.");
    }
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
          headers: this.headers,
          signal: controller.signal
        });
      } else {
        res = await fetchImpl(this.url, {
          method: "POST",
          body: JSON.stringify(payload),
          credentials: this.credentials,
          headers: { "Content-Type": "application/json", ...this.headers },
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

// src/local-channel/websocket.ts
var WS_OPEN = 1;
var WS_HIGH_WATER_MARK = 1024 * 1024;
var delay = (ms) => new Promise((resolve) => {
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
  /** Register a handler for server-initiated streams. */
  onStream(handler) {
    this.streamHandler = handler;
  }
  connect() {
    this.closedByUser = false;
    return this.ensureOpen();
  }
  async send(req) {
    const message = {
      v: QRPC_PROTOCOL_VERSION,
      type: "call",
      id: req.id,
      service: req.additionID,
      method: req.method,
      args: req.args,
      meta: this.requestTimeout > 0 ? { timeout: this.requestTimeout } : void 0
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
  /** Request cooperative cancellation and await the server's ack. */
  async cancel(id, reason) {
    await this.ensureOpen();
    const message = {
      v: QRPC_PROTOCOL_VERSION,
      type: "cancel",
      id,
      reason
    };
    const frame = await encodeFrame(message);
    const waiter = new Promise((resolve, reject) => {
      const timeout = this.requestTimeout > 0 ? this.requestTimeout : 3e4;
      const entry = { resolve, reject };
      entry.timer = setTimeout(() => {
        this.cancelWaiters.delete(id);
        reject(new QrpcError({
          code: QrpcErrorCode.TIMEOUT,
          message: `Cancel ack timeout after ${timeout}ms.`,
          origin: "transport"
        }));
      }, timeout);
      this.cancelWaiters.set(id, entry);
    });
    try {
      await this.enqueueSend(async () => {
        await this.waitForCapacity();
        this.socket.send(frame);
      });
    } catch (e) {
      const entry = this.cancelWaiters.get(id);
      if (entry) {
        if (entry.timer) {
          clearTimeout(entry.timer);
        }
        this.cancelWaiters.delete(id);
        entry.reject(e);
      }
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
      await delay(5);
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
          await delay(this.backoffDelay());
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
  async send(req) {
    const { payload, binaries } = extractBinary(req);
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
        ...this.axiosOptions
      });
      return this.parseResponse(res2);
    }
    const res = await axios.post(this.remotePath, payload, {
      headers: { "mjRPCClient": req.mjRPCClient },
      withCredentials: true,
      validateStatus: () => true,
      ...this.axiosOptions
    });
    return this.parseResponse(res);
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
  async send(req) {
    return this.dummyProtocol.send(req);
  }
};

// src/local-channel/dummyProtocol.ts
var DummyProtocol = class {
  constructor(cb) {
    this.cb = cb;
  }
  async send(obj) {
    return await this.cb(obj);
  }
};

// src/transport-client.ts
function createClientTransport(options) {
  if (options.type === "websocket") {
    return new WebSocketChannel(options.url, options);
  }
  return new FetchChannel(options.url, options);
}
export {
  AxoisChannel,
  DummyProtocol,
  FetchChannel,
  QrpcClientFactory,
  QrpcError,
  QrpcErrorCode,
  Qrpclient,
  WebSocketChannel,
  QrpcClientFactory as clientFactory,
  createClientTransport,
  dummyChannel
};
//# sourceMappingURL=client.mjs.map
