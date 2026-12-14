"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.QrpcClientFactory = exports.Qrpclient = void 0;
const remote_1 = require("./remote");
const random_id_1 = require("./utils/random-id");
const serializationError_1 = require("./utils/serializationError");
class Qrpclient {
    constructor(rpcChannel) {
        this.rpcClientVersion = '0.1b';
        this.rpcChannel = rpcChannel;
    }
    async remoteCall(method, args, additionID) {
        const reqData = {
            mjRPCClient: this.rpcClientVersion,
            method: method,
            args: args,
            additionID: additionID,
            id: (0, random_id_1.getUniqueID)(),
        };
        let data;
        try {
            data = await this.rpcChannel.send(reqData);
        }
        catch (e) {
            return {
                isErr: true,
                local: {
                    isErr: true,
                    errCode: 0,
                    errMsg: (0, serializationError_1.serializationError)(e),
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
        };
        if (data == undefined || typeof data.isErr !== 'boolean') {
            result.isErr = true;
            result.local.isErr = true;
            result.local.errCode = 1;
            result.local.errMsg = 'RPC return data format error.';
            return result;
        }
        if (!data.isErr) {
            result.isErr = false;
            result.data = data.remoteReturned;
        }
        else {
            result.isErr = true;
            result.data = data.remoteThrowed;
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
                    errCode: 403,
                    errMsg: `Server push method '${request.method}' is not allowed.`,
                };
            }
            try {
                dispatcher.checkRequestType(request);
                return await dispatcher.parseMethod(request);
            }
            catch (e) {
                return {
                    isErr: true,
                    errCode: 1,
                    errMsg: 'Error occours when handling push call.',
                    remoteThrowed: (0, serializationError_1.serializationError)(e),
                };
            }
        });
    }
    load() {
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
                    var _a;
                    const res = await this.client.remoteCall(props, args, this.additionID);
                    if (!res.isErr) {
                        return res.data;
                    }
                    else if (res.remote !== undefined && res.remote.isErr) {
                        const remote = res.remote;
                        let remoteErr = new Error();
                        if (remote.remoteThrowed) {
                            let parsed;
                            try {
                                parsed = JSON.parse(remote.remoteThrowed);
                            }
                            catch (e) {
                                parsed = remote.remoteThrowed;
                            }
                            if (parsed && typeof parsed === 'object') {
                                remoteErr = Object.assign(new Error(), parsed);
                                if (!remoteErr.message) {
                                    remoteErr.message = typeof parsed.message === 'string'
                                        ? parsed.message
                                        : String(remote.remoteThrowed);
                                }
                                // @ts-ignore
                                remoteErr.remoteThrowdError = (_a = parsed.message) !== null && _a !== void 0 ? _a : remote.remoteThrowed;
                            }
                            else {
                                remoteErr = new Error(typeof parsed === 'string' ? parsed : String(parsed));
                                // @ts-ignore
                                remoteErr.remoteThrowdError = remoteErr.message;
                            }
                        }
                        // Errors without a remote exception object (e.g. an unknown
                        // method) only carry errMsg; make it the Error message.
                        if (!remoteErr.message && remote.errMsg) {
                            remoteErr.message = remote.errMsg;
                        }
                        if (remote.errMsg) {
                            // @ts-ignore
                            remoteErr.remoteErrorMassage = remote.errMsg;
                        }
                        // Preserve error code 0 (e.g. unknown method) by checking
                        // for undefined rather than truthiness.
                        if (remote.errCode !== undefined) {
                            // @ts-ignore
                            remoteErr.remoteErrorCode = remote.errCode;
                        }
                        throw remoteErr;
                    }
                    else {
                        if (res.local.errMsg) {
                            let errorData;
                            if (typeof res.local.errMsg === 'string') {
                                try {
                                    errorData = JSON.parse(res.local.errMsg);
                                }
                                catch (e) {
                                    errorData = { errorMsg: res.local.errMsg };
                                }
                            }
                            else {
                                errorData = res.local.errMsg;
                            }
                            if (typeof errorData === 'string') {
                                errorData = { errorMsg: errorData };
                            }
                            throw Object.assign(new Error(), errorData);
                        }
                        else {
                            throw new Error('unexpect error.');
                        }
                    }
                };
                methodCache.set(props, method);
                return method;
            }
        });
    }
}
exports.QrpcClientFactory = QrpcClientFactory;
//# sourceMappingURL=local.js.map