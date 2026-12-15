"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.QrpcClientFactory = exports.Qrpclient = void 0;
const remote_1 = require("./remote");
const errors_1 = require("./errors");
const tasks_1 = require("./tasks");
const random_id_1 = require("./utils/random-id");
const serializationError_1 = require("./utils/serializationError");
class Qrpclient {
    constructor(rpcChannel) {
        this.rpcClientVersion = '0.1b';
        this.rpcChannel = rpcChannel;
    }
    async remoteCall(method, args, additionID, options) {
        var _a;
        const reqData = {
            mjRPCClient: this.rpcClientVersion,
            method: method,
            args: args,
            additionID: additionID,
            id: (0, random_id_1.getUniqueID)(),
        };
        let data;
        try {
            data = await this.rpcChannel.send(reqData, options);
        }
        catch (e) {
            const error = e instanceof errors_1.QrpcError
                ? e.toInfo()
                : {
                    code: errors_1.QrpcErrorCode.INTERNAL_ERROR,
                    message: (_a = e === null || e === void 0 ? void 0 : e.message) !== null && _a !== void 0 ? _a : String(e),
                    origin: 'transport',
                    data: (0, serializationError_1.serializationError)(e),
                };
            return {
                isErr: true,
                local: {
                    isErr: true,
                    error,
                },
                request: reqData,
            };
        }
        const result = {
            isErr: false,
            local: {
                isErr: false
            },
            remote: data,
            request: reqData,
            taskId: data.taskId,
        };
        if (data == undefined || typeof data.isErr !== 'boolean') {
            result.isErr = true;
            result.local.isErr = true;
            result.local.error = {
                code: errors_1.QrpcErrorCode.INVALID_RESPONSE,
                message: 'RPC return data format error.',
                origin: 'transport',
            };
            return result;
        }
        if (!data.isErr) {
            result.isErr = false;
            result.data = data.remoteReturned;
        }
        else {
            result.isErr = true;
            result.data = data.error;
        }
        return result;
    }
}
exports.Qrpclient = Qrpclient;
class QrpcClientFactory {
    constructor(rpcChannel, additionID = 'default') {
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
        if (typeof channel.onCall !== 'function') {
            throw new Error('The configured transport does not support server push.');
        }
        const allowedMethods = (options === null || options === void 0 ? void 0 : options.methods) ? new Set(options.methods) : undefined;
        const dispatcher = new remote_1.qRPCServer(service);
        channel.onCall(async (request) => {
            if (allowedMethods && !allowedMethods.has(request.method)) {
                return {
                    isErr: true,
                    error: {
                        code: errors_1.QrpcErrorCode.FORBIDDEN,
                        message: `Server push method '${request.method}' is not allowed.`,
                        origin: 'remote',
                    },
                };
            }
            try {
                dispatcher.checkRequestType(request);
                return await dispatcher.parseMethod(request);
            }
            catch (e) {
                if (e instanceof errors_1.QrpcError) {
                    return { isErr: true, error: { ...e.toInfo(), origin: 'remote' } };
                }
                return {
                    isErr: true,
                    error: {
                        code: errors_1.QrpcErrorCode.INTERNAL_ERROR,
                        message: 'Error occours when handling push call.',
                        origin: 'remote',
                        data: (0, serializationError_1.serializationError)(e),
                    },
                };
            }
        });
        if (typeof channel.onNotify === 'function') {
            channel.onNotify(async (request) => {
                if (allowedMethods && !allowedMethods.has(request.method)) {
                    return;
                }
                try {
                    dispatcher.checkRequestType(request);
                    await dispatcher.parseMethod(request);
                }
                catch (e) {
                    // One-way notification: there is no result to return.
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
        return this.createProxy(tasks_1.QRPC_TASK_SERVICE);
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
        var _a;
        var _b, _c;
        const info = (_c = (_b = (_a = res.remote) === null || _a === void 0 ? void 0 : _a.error) !== null && _b !== void 0 ? _b : res.local.error) !== null && _c !== void 0 ? _c : {
            code: errors_1.QrpcErrorCode.INTERNAL_ERROR,
            message: 'unexpect error.',
            origin: 'local',
        };
        return new errors_1.QrpcError(info, res.request.id);
    }
    createProxy(additionID) {
        const methodCache = new Map();
        // These properties are touched implicitly by `await`, `console.log` and
        // `JSON.stringify`. Treating them as RPC methods would trigger bogus
        // remote calls, so they must stay undefined.
        const reserved = new Set([
            'then', 'catch', 'finally', 'toJSON', 'inspect',
            'constructor', 'prototype', '__proto__', 'toString', 'valueOf',
        ]);
        return new Proxy({}, {
            get: (target, props) => {
                if (typeof props !== 'string' || reserved.has(props)) {
                    return undefined;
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
}
exports.QrpcClientFactory = QrpcClientFactory;
//# sourceMappingURL=local.js.map