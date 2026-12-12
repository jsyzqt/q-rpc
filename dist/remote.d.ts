import { rpcResponse, rpcRequest } from './interfaces';
/**
 * Returns the transport context (`req`/`res`, WebSocket connection, ...) for the
 * current call. Unlike the legacy `__innerRpcObjects` field this is safe to read
 * after an `await` under concurrent calls (on Node).
 */
export declare const getRpcContext: () => any[] | undefined;
export declare class qRPCServer<T> {
    private readonly registerService;
    private readonly serviceMethods;
    private checkTypeList;
    constructor(registerService: any);
    private collectMethods;
    private installContextAccessor;
    regSev(): T;
    checkRequestType(reqData: rpcRequest): boolean;
    parseMethod(reqData: rpcRequest, ...args: any): Promise<rpcResponse>;
}
//# sourceMappingURL=remote.d.ts.map