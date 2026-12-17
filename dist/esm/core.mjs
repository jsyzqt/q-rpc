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

// src/tasks.ts
var QRPC_TASK_SERVICE = "__qrpc_task";
var SequentialTaskIdGenerator = class {
  next() {
    return `task_${getUniqueID()}`;
  }
};
var InMemoryTaskStore = class {
  constructor(clock = () => Date.now()) {
    this.clock = clock;
    this.tasks = /* @__PURE__ */ new Map();
    this.idempotency = /* @__PURE__ */ new Map();
  }
  begin(record) {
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
  get(taskId) {
    return this.tasks.get(taskId);
  }
  update(taskId, patch) {
    const record = this.tasks.get(taskId);
    if (!record) {
      return;
    }
    Object.assign(record, patch, { updatedAt: this.clock() });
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
    return taskId ? this.tasks.get(taskId) : void 0;
  }
  purgeExpired(now = this.clock()) {
    for (const [taskId, record] of this.tasks) {
      if (record.expiresAt !== void 0 && record.expiresAt <= now) {
        this.tasks.delete(taskId);
        if (record.idempotencyKey) {
          this.idempotency.delete(record.idempotencyKey);
        }
      }
    }
  }
};
var isTerminal = (status) => {
  return status === "succeeded" || status === "failed" || status === "cancelled" || status === "expired";
};
var delay = (ms) => new Promise((resolve) => {
  setTimeout(resolve, ms);
});
var QrpcTaskRegistry = class {
  constructor(options = {}) {
    this.inflight = /* @__PURE__ */ new Map();
    this.clock = options.clock ?? (() => Date.now());
    this.store = options.store ?? new InMemoryTaskStore(this.clock);
    this.idGenerator = options.idGenerator ?? new SequentialTaskIdGenerator();
    this.taskTtlMs = options.taskTtlMs ?? 5 * 60 * 1e3;
    this.defaultWaitTimeoutMs = options.defaultWaitTimeoutMs ?? 3e4;
    this.pollIntervalMs = options.pollIntervalMs ?? 25;
  }
  now() {
    return this.clock();
  }
  get taskStore() {
    return this.store;
  }
  async execute(request, call, executor) {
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
      markCallReplayed(call);
      return this.replayOrWait(begun.record, call);
    }
    call.taskId = record.taskId;
    const controller = new AbortController();
    this.inflight.set(record.taskId, { controller });
    const externalSignal = call.signal;
    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort();
      } else {
        externalSignal.addEventListener("abort", () => controller.abort());
      }
    }
    call.signal = controller.signal;
    try {
      await this.store.update(record.taskId, { status: "running" });
      const response = await executor();
      if (controller.signal.aborted) {
        const error = {
          code: QrpcErrorCode.CANCELLED,
          message: "Task cancelled.",
          origin: "remote"
        };
        await this.finish(record.taskId, "cancelled", { error });
        return { isErr: true, error };
      }
      if (response.isErr) {
        await this.finish(record.taskId, "failed", { error: response.error });
      } else {
        await this.finish(record.taskId, "succeeded", { result: response.remoteReturned });
      }
      return response;
    } catch (e) {
      const error = e instanceof QrpcError ? e.toInfo() : {
        code: QrpcErrorCode.INTERNAL_ERROR,
        message: e?.message ?? "Task failed.",
        origin: "remote"
      };
      await this.finish(record.taskId, "failed", { error });
      return { isErr: true, error };
    } finally {
      this.inflight.delete(record.taskId);
      if (this.store.purgeExpired) {
        await this.store.purgeExpired();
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
  waitTimeout(call) {
    if (call.deadline !== void 0) {
      return Math.max(1, call.deadline - this.now());
    }
    return this.defaultWaitTimeoutMs;
  }
  async finish(taskId, status, patch) {
    await this.store.update(taskId, {
      status,
      expiresAt: this.now() + this.taskTtlMs,
      ...patch
    });
  }
  async get(taskId, owner) {
    if (this.store.purgeExpired) {
      await this.store.purgeExpired();
    }
    const record = await this.store.get(taskId);
    if (!record) {
      return void 0;
    }
    this.checkOwner(record, owner);
    if (record.expiresAt !== void 0 && record.expiresAt <= this.now()) {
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
    return record;
  }
  async cancel(taskId, owner) {
    const record = await this.get(taskId, owner);
    if (!record) {
      throw new QrpcError({
        code: QrpcErrorCode.TASK_NOT_FOUND,
        message: `Task '${taskId}' not found.`,
        origin: "remote"
      });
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
  async wait(taskId, timeoutMs) {
    const waitMs = timeoutMs ?? this.defaultWaitTimeoutMs;
    const deadline = this.now() + waitMs;
    while (true) {
      if (this.store.purgeExpired) {
        await this.store.purgeExpired();
      }
      const record = await this.store.get(taskId);
      if (!record) {
        throw new QrpcError({
          code: QrpcErrorCode.TASK_NOT_FOUND,
          message: `Task '${taskId}' not found.`,
          origin: "remote"
        });
      }
      if (record.expiresAt !== void 0 && record.expiresAt <= this.now()) {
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
    const record = await this.registry.get(taskId, currentTaskOwner());
    if (!record) {
      throw new QrpcError({
        code: QrpcErrorCode.TASK_NOT_FOUND,
        message: `Task '${taskId}' not found.`,
        origin: "remote"
      });
    }
    return record;
  }
  async getByIdempotencyKey(idempotencyKey) {
    const record = await this.registry.getByIdempotencyKey(idempotencyKey, currentTaskOwner());
    if (!record) {
      throw new QrpcError({
        code: QrpcErrorCode.TASK_NOT_FOUND,
        message: `Task for idempotency key '${idempotencyKey}' not found.`,
        origin: "remote"
      });
    }
    return record;
  }
  async cancel(taskId) {
    return this.registry.cancel(taskId, currentTaskOwner());
  }
  async wait(taskId, timeoutMs) {
    return this.registry.wait(taskId, timeoutMs);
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
  TASKS: "qrpc_tasks"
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
var QrpcMetricsRegistry = class {
  constructor() {
    this.counters = /* @__PURE__ */ new Map();
    this.gauges = /* @__PURE__ */ new Map();
    this.histogramValues = /* @__PURE__ */ new Map();
  }
  onMetric(event) {
    const key = metricKey(event.name, event.labels);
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
        if (values.length > 1e4) {
          values.shift();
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
      meta: Object.keys(meta).length > 0 ? meta : void 0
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

// src/policy.ts
var DEFAULT_POLICY_TIMEOUT_MS = 1e4;
var DEFAULT_AFTER_CALL_TIMEOUT_MS = 1e3;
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
var safeError = (code, message) => ({
  isErr: true,
  error: { code, message, origin: "remote" }
});
var policyErrorResponse = (e, label) => {
  if (e instanceof QrpcError) {
    const error = {
      code: e.code,
      message: e.message,
      origin: "remote"
    };
    return { isErr: true, error };
  }
  const message = label === "resolveContext" ? "Failed to build call context." : label === "beforeCall" ? "Call authorization failed." : "Policy evaluation failed.";
  return safeError(QrpcErrorCode.INTERNAL_ERROR, message);
};
var emitMetric = (metrics, event) => {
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
  let enteredBeforeCall = false;
  let rejectedByPolicy = false;
  let contextSnapshot;
  let beforeCallView;
  try {
    qrpcServer.checkRequestType(request);
    const resolver = qrpcServer.resolveRoute;
    if (resolver) {
      route = await resolver.call(qrpcServer, request);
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
        beforeCallView = buildPolicyCall(call, contextSnapshot, kind, args);
      } catch (e) {
        response = policyErrorResponse(e, "resolveContext");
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
      const useTask = kind === "call" && !!options.taskRegistry && (options.idempotencyKey !== void 0 || options.taskId !== void 0 || options.meta?.task === true);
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
    try {
      await runPolicyHook(
        "afterCall",
        afterCallTimeoutMs,
        () => options.policy.afterCall(view, outcome)
      );
    } catch (e) {
    }
  }
  if (options.metrics) {
    const labels = {
      transport: finalCall.transport,
      service: route?.found ? route.service : "unknown",
      method: route?.found ? route.method : "unknown"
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
          origin: response.error?.origin ?? ""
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
var WsConnection = class {
  constructor(socket, req, pushTimeout, maxPendingPushes) {
    this.socket = socket;
    this.req = req;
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
  notify(method, args = [], additionID = "server") {
    return this.send({
      v: QRPC_PROTOCOL_VERSION,
      type: "notify",
      service: additionID,
      method,
      args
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
    validatePolicyOptions(options, qrpcServer);
    this.createContext = options.createContext;
    this.verifyClient = options.verifyClient;
    this.allowedOrigins = options.allowedOrigins;
    this.pushTimeout = options.pushTimeout ?? 3e4;
    this.maxPendingPushes = options.maxPendingPushes ?? 1024;
    this.maxConcurrentCalls = options.maxConcurrentCalls ?? 32;
    this.heartbeatInterval = options.heartbeatInterval ?? 0;
    this.taskRegistry = options.taskRegistry;
    this.metrics = options.metrics;
    this.policy = options.policy;
    this.taskPolicy = options.taskPolicy;
    this.policyMode = options.policyMode;
    this.policyTimeoutMs = options.policyTimeoutMs;
    this.afterCallTimeoutMs = options.afterCallTimeoutMs;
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
    this.metrics?.onMetric?.({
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
    const connection = new WsConnection(socket, req, this.pushTimeout, this.maxPendingPushes);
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
    this.metrics?.onMetric?.({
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
      this.emitConnectionGauge();
      connection.rejectAll(new QrpcError({
        code: QrpcErrorCode.CONNECTION_CLOSED,
        message: "Connection error.",
        origin: "transport"
      }));
    });
    socket.on("close", () => {
      this.connections.delete(connection.id);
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
    if (connection.inflight.has(message.id)) {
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
        kind: "call",
        policyInput
      });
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
      kind: "notify",
      policyInput
    }).catch(() => void 0);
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
  QrpcWsServer,
  Qrpclient,
  remote_channel_exports as RemoteChannel,
  SequentialTaskIdGenerator,
  qRPCServer as Server,
  WebSocketChannel,
  wsFrame_exports as WsFrame,
  QrpcClientFactory as clientFactory,
  createClientTransport,
  createServerTransport,
  dispatchCall,
  dispatchRequest,
  getRpcCallContext,
  getRpcContext,
  httpStatusForError,
  qRPCServer,
  rpcErrorResponse,
  validatePolicyOptions
};
//# sourceMappingURL=core.mjs.map
