import { rpcResponse, rpcRequest } from './interfaces';
import { serializationError } from './utils/serializationError';
import { checkVariableType, VariableCheckUnitType } from './utils/typeCheck';

interface RpcContextStorage {
    run<R>(store: any[], callback: () => R): R;
    getStore(): any[] | undefined;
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
export const getRpcContext = (): any[] | undefined => rpcContextStorage?.getStore();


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


export class qRPCServer<T> {
    private readonly serviceMethods: any[];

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

    constructor(private readonly registerService: any) {
        this.serviceMethods = this.collectMethods();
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
            get: () => rpcContextStorage?.getStore() ?? [],
            set: () => { /* context is provided through AsyncLocalStorage */ },
        });
    }

    public regSev(): T {

        return this.registerService;
    }

    public checkRequestType(reqData: rpcRequest){
        return checkVariableType(reqData, this.checkTypeList);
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

    public async parseMethod(reqData: rpcRequest, ...args: any): Promise<rpcResponse> {
        // try {
        //     this.checkVariableType(reqData);
            // console.log('=============')
            for (let methodName of this.serviceMethods) {
                if (methodName === reqData.method) {
                    try {
                        const context = [...args];
                        const invoke = async () => {
                            // Legacy field; backed by AsyncLocalStorage on Node.
                            this.registerService.__innerRpcObjects = context;
                            return await Reflect.apply(this.registerService[methodName], this.registerService, [...reqData.args]) as any
                        };
                        const re = rpcContextStorage
                            ? await rpcContextStorage.run(context, invoke)
                            : await invoke();
                        return {
                            isErr: false,
                            remoteReturned: re
                        };
                    }
                    catch (e) {
                        // let serializedError: string|undefined;
                        // if (isError(e)) {
                        //     serializedError = JSON.stringify(e, Object.getOwnPropertyNames(e));
                        // } else if (typeof e === 'string') {
                        //     serializedError = e;
                        // }
                        return {
                            isErr: true,
                            errCode: 1,
                            errMsg: 'Function throw an error.',
                            remoteThrowed: serializationError(e)
                        }
                    }
                }
            }
            return {
                isErr: true,
                errCode: 0,
                errMsg: 'No specified Method.'
            }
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