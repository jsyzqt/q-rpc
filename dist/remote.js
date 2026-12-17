"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.qRPCServer = exports.hasRpcContextStorage = exports.getRpcCallContext = exports.getRpcContext = void 0;
const context_1 = require("./context");
const errors_1 = require("./errors");
const serializationError_1 = require("./utils/serializationError");
const typeCheck_1 = require("./utils/typeCheck");
// Use AsyncLocalStorage where available (Node) so the per-call context is not
// shared between concurrent invocations. Resolved lazily so browser bundles do
// not try to include `async_hooks`.
let rpcContextStorage;
try {
    const req = typeof require === 'function' ? require : undefined;
    if (req) {
        const { AsyncLocalStorage } = req('async_hooks');
        const storage = new AsyncLocalStorage();
        rpcContextStorage = {
            run: (store, callback) => storage.run(store, callback),
            getStore: () => storage.getStore(),
        };
    }
}
catch (e) {
    rpcContextStorage = undefined;
}
/**
 * Returns the transport context (`req`/`res`, WebSocket connection, ...) for the
 * current call. Unlike the legacy `__innerRpcObjects` field this is safe to read
 * after an `await` under concurrent calls (on Node).
 */
const getRpcContext = () => { var _a; return (_a = rpcContextStorage === null || rpcContextStorage === void 0 ? void 0 : rpcContextStorage.getStore()) === null || _a === void 0 ? void 0 : _a.args; };
exports.getRpcContext = getRpcContext;
/**
 * Returns the structured context (requestId/service/method/task/signal/meta) for
 * the current call, safe to read across awaits (on Node).
 */
const getRpcCallContext = () => { var _a; return (_a = rpcContextStorage === null || rpcContextStorage === void 0 ? void 0 : rpcContextStorage.getStore()) === null || _a === void 0 ? void 0 : _a.call; };
exports.getRpcCallContext = getRpcCallContext;
/** True when AsyncLocalStorage-backed per-call context storage is available. */
const hasRpcContextStorage = () => !!rpcContextStorage;
exports.hasRpcContextStorage = hasRpcContextStorage;
// type VariableCheckListType = {
//     name: string,
//     type: 'string' | 'number' | 'array',
//     checked?: boolean
// }
// const isError = (e: any) => {
//     return e &&
//         e.stack &&
//         e.message &&
//         typeof e.stack === 'string' &&
//         typeof e.message === 'string';
// };
class qRPCServer {
    constructor(registerService, options = {}) {
        this.registerService = registerService;
        this.checkTypeList = [
            {
                name: 'mjRPCClient',
                type: 'string'
            },
            {
                name: 'method',
                type: 'string'
            },
            {
                name: 'args',
                type: 'array'
            },
            {
                name: 'additionID',
                type: 'string'
            },
            {
                name: 'id',
                type: 'string'
            }
        ];
        this.supportedClientVersions = options.supportedClientVersions;
        const collected = this.collectMethods();
        if (options.methods) {
            const allowed = new Set(options.methods);
            this.serviceMethods = collected.filter(name => typeof name === 'string' && allowed.has(name));
        }
        else {
            this.serviceMethods = collected;
        }
        this.installContextAccessor();
    }
    collectMethods() {
        const methods = new Set();
        // Walk the prototype chain so inherited methods are exposed too.
        let proto = Object.getPrototypeOf(this.registerService);
        while (proto && proto !== Object.prototype) {
            for (const name of Reflect.ownKeys(proto)) {
                if (name === 'constructor') {
                    continue;
                }
                const descriptor = Object.getOwnPropertyDescriptor(proto, name);
                if (descriptor && typeof descriptor.value === 'function') {
                    methods.add(name);
                }
            }
            proto = Object.getPrototypeOf(proto);
        }
        // Support plain-object services and instance-level arrow functions.
        for (const name of Object.keys(this.registerService)) {
            const descriptor = Object.getOwnPropertyDescriptor(this.registerService, name);
            if (descriptor && typeof descriptor.value === 'function') {
                methods.add(name);
            }
        }
        return [...methods];
    }
    installContextAccessor() {
        if (!rpcContextStorage) {
            return;
        }
        const descriptor = Object.getOwnPropertyDescriptor(this.registerService, '__innerRpcObjects');
        if (descriptor && descriptor.get === undefined) {
            // An own data property already exists; do not clobber it.
            return;
        }
        Object.defineProperty(this.registerService, '__innerRpcObjects', {
            configurable: true,
            enumerable: false,
            get: () => { var _a; var _b; return (_b = (_a = rpcContextStorage === null || rpcContextStorage === void 0 ? void 0 : rpcContextStorage.getStore()) === null || _a === void 0 ? void 0 : _a.args) !== null && _b !== void 0 ? _b : []; },
            set: () => { },
        });
    }
    regSev() {
        return this.registerService;
    }
    /** Resolve the canonical route and method allowlist without executing it. */
    resolveRoute(reqData) {
        const method = reqData.method;
        const callable = this.serviceMethods.some(name => name === method);
        return {
            service: reqData.additionID,
            method,
            found: true,
            callable,
        };
    }
    validatePolicySupport() {
        // qRPCServer always provides a side-effect-free route resolver.
    }
    checkRequestType(reqData) {
        var _a;
        if (this.supportedClientVersions && reqData && !this.supportedClientVersions.includes(reqData.mjRPCClient)) {
            throw new errors_1.QrpcError({
                code: errors_1.QrpcErrorCode.UNSUPPORTED_VERSION,
                message: `Unsupported client version '${reqData.mjRPCClient}'. Supported: ${this.supportedClientVersions.join(', ')}.`,
                origin: 'protocol',
            });
        }
        try {
            return (0, typeCheck_1.checkVariableType)(reqData, this.checkTypeList);
        }
        catch (e) {
            throw new errors_1.QrpcError({
                code: errors_1.QrpcErrorCode.INVALID_REQUEST,
                message: (_a = e === null || e === void 0 ? void 0 : e.message) !== null && _a !== void 0 ? _a : 'Invalid request.',
                origin: 'protocol',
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
        var _a;
        // try {
        //     this.checkVariableType(reqData);
        // console.log('=============')
        for (let methodName of this.serviceMethods) {
            if (methodName === reqData.method) {
                try {
                    const call = args.find(context_1.isQrpcCallContext);
                    const contextArgs = args.filter((arg) => !(0, context_1.isQrpcCallContext)(arg));
                    const store = { args: contextArgs, call };
                    const invoke = async () => {
                        // Legacy field; backed by AsyncLocalStorage on Node.
                        this.registerService.__innerRpcObjects = contextArgs;
                        return await Reflect.apply(this.registerService[methodName], this.registerService, [...reqData.args]);
                    };
                    const re = rpcContextStorage
                        ? await rpcContextStorage.run(store, invoke)
                        : await invoke();
                    return {
                        isErr: false,
                        remoteReturned: re
                    };
                }
                catch (e) {
                    if (e instanceof errors_1.QrpcError) {
                        return { isErr: true, error: { ...e.toInfo(), origin: 'remote' } };
                    }
                    return {
                        isErr: true,
                        error: {
                            code: errors_1.QrpcErrorCode.INTERNAL_ERROR,
                            message: (_a = e === null || e === void 0 ? void 0 : e.message) !== null && _a !== void 0 ? _a : 'Function throw an error.',
                            origin: 'remote',
                            data: (0, serializationError_1.serializationError)(e),
                        },
                    };
                }
            }
        }
        return {
            isErr: true,
            error: {
                code: errors_1.QrpcErrorCode.METHOD_NOT_FOUND,
                message: 'No specified Method.',
                origin: 'remote',
            },
        };
        // } catch (e) {
        // return {
        //     isErr: true,
        //     errCode: 0,
        //     errMsg: 'Error occours when checking input request data.',
        //     remoteThrowed: serializationError(e)
        // }
        // }
    }
}
exports.qRPCServer = qRPCServer;
//# sourceMappingURL=remote.js.map