import { QrpcCallContext, QrpcDispatcher, QrpcResolvedRoute, rpcResponse, rpcRequest } from './interfaces';
import { isQrpcCallContext } from './context';
import { QrpcError, QrpcErrorCode } from './errors';
import { serializationError } from './utils/serializationError';
import { checkVariableType, VariableCheckUnitType } from './utils/typeCheck';

export interface QRPCServerOptions {
    /**
     * When provided, requests whose `mjRPCClient` is not in this list are
     * rejected. Omit to accept every client version (backward compatible).
     */
    supportedClientVersions?: string[];
    /**
     * When provided, only these method names can be invoked remotely. Omit to
     * expose every public/instance method (backward compatible). An empty array
     * exposes nothing.
     */
    methods?: string[];
}

interface RpcStore {
    args: any[];
    call?: QrpcCallContext;
}

interface RpcContextStorage {
    run<R>(store: RpcStore, callback: () => R): R;
    getStore(): RpcStore | undefined;
}

// Use AsyncLocalStorage where available (Node) so the per-call context is not
// shared between concurrent invocations. Resolved lazily so browser bundles do
// not try to include `async_hooks`.
let rpcContextStorage: RpcContextStorage | undefined;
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
} catch (e) {
    rpcContextStorage = undefined;
}

/**
 * Returns the transport context (`req`/`res`, WebSocket connection, ...) for the
 * current call. Unlike the legacy `__innerRpcObjects` field this is safe to read
 * after an `await` under concurrent calls (on Node).
 */
export const getRpcContext = (): any[] | undefined => rpcContextStorage?.getStore()?.args;

/**
 * Returns the structured context (requestId/service/method/task/signal/meta) for
 * the current call, safe to read across awaits (on Node).
 */
export const getRpcCallContext = (): QrpcCallContext | undefined => rpcContextStorage?.getStore()?.call;

/** True when AsyncLocalStorage-backed per-call context storage is available. */
export const hasRpcContextStorage = (): boolean => !!rpcContextStorage;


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


export class qRPCServer<T> implements QrpcDispatcher {
    private readonly serviceMethods: PropertyKey[];
    private readonly supportedClientVersions?: string[];

    private checkTypeList: VariableCheckUnitType[] = [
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

    constructor(private readonly registerService: any, options: QRPCServerOptions = {}) {
        this.supportedClientVersions = options.supportedClientVersions;

        const collected = this.collectMethods();
        if (options.methods) {
            const allowed = new Set(options.methods);
            this.serviceMethods = collected.filter(name => typeof name === 'string' && allowed.has(name));
        } else {
            this.serviceMethods = collected;
        }

        this.installContextAccessor();
    }

    private collectMethods(): PropertyKey[] {
        const methods = new Set<PropertyKey>();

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

    private installContextAccessor(): void {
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
            get: () => rpcContextStorage?.getStore()?.args ?? [],
            set: () => { /* context is provided through AsyncLocalStorage */ },
        });
    }

    public regSev(): T {

        return this.registerService;
    }

    /** Resolve the canonical route and method allowlist without executing it. */
    public resolveRoute(reqData: rpcRequest): QrpcResolvedRoute {
        const method = reqData.method;
        const callable = this.serviceMethods.some(name => name === method);
        return {
            service: reqData.additionID,
            method,
            found: true,
            callable,
        };
    }

    public validatePolicySupport(): void {
        // qRPCServer always provides a side-effect-free route resolver.
    }

    public checkRequestType(reqData: rpcRequest){
        if (this.supportedClientVersions && reqData && !this.supportedClientVersions.includes(reqData.mjRPCClient)) {
            throw new QrpcError({
                code: QrpcErrorCode.UNSUPPORTED_VERSION,
                message: `Unsupported client version '${reqData.mjRPCClient}'. Supported: ${this.supportedClientVersions.join(', ')}.`,
                origin: 'protocol',
            });
        }
        try {
            return checkVariableType(reqData, this.checkTypeList);
        } catch (e) {
            throw new QrpcError({
                code: QrpcErrorCode.INVALID_REQUEST,
                message: (e as Error)?.message ?? 'Invalid request.',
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
    public async parseMethod(reqData: rpcRequest, ...args: any): Promise<rpcResponse> {
        // try {
        //     this.checkVariableType(reqData);
            // console.log('=============')
            for (let methodName of this.serviceMethods) {
                if (methodName === reqData.method) {
                    try {
                        const call = args.find(isQrpcCallContext);
                        const contextArgs = args.filter((arg: any) => !isQrpcCallContext(arg));
                        const store: RpcStore = { args: contextArgs, call };
                        const invoke = async () => {
                            // Legacy field; backed by AsyncLocalStorage on Node.
                            this.registerService.__innerRpcObjects = contextArgs;
                            return await Reflect.apply(this.registerService[methodName], this.registerService, [...reqData.args]) as any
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
                        if (e instanceof QrpcError) {
                            return { isErr: true, error: { ...e.toInfo(), origin: 'remote' } };
                        }
                        return {
                            isErr: true,
                            error: {
                                code: QrpcErrorCode.INTERNAL_ERROR,
                                message: (e as any)?.message ?? 'Function throw an error.',
                                origin: 'remote',
                                data: serializationError(e),
                            },
                        };
                    }
                }
            }
            return {
                isErr: true,
                error: {
                    code: QrpcErrorCode.METHOD_NOT_FOUND,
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