import { rpcCallback, rpcRequest, rpcResponse, QrpcChannel, QrpcClientTransport, QrpcSendOptions } from './interfaces';

import { qRPCServer } from './remote';
import { QrpcError, QrpcErrorCode } from './errors';
import { QrpcTaskService, QRPC_TASK_SERVICE } from './tasks';
import { getUniqueID } from './utils/random-id';
import { serializationError } from './utils/serializationError';

export class Qrpclient {
    private readonly rpcClientVersion = '0.1b';
    private readonly rpcChannel: QrpcChannel;

    constructor(rpcChannel: QrpcChannel) {
        this.rpcChannel = rpcChannel;
    }

    public async remoteCall(method: string, args: any[], additionID: string, options?: QrpcSendOptions): Promise<rpcCallback> {

        const reqData: rpcRequest = {
            mjRPCClient: this.rpcClientVersion,
            method: method,
            args: args,
            additionID: additionID,
            id: getUniqueID(),
        };

        let data: rpcResponse;
        try {
            data = await this.rpcChannel.send(reqData, options);
        } catch (e) {
            const error = e instanceof QrpcError
                ? e.toInfo()
                : {
                    code: QrpcErrorCode.INTERNAL_ERROR,
                    message: (e as any)?.message ?? String(e),
                    origin: 'transport' as const,
                    data: serializationError(e),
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

        const result: rpcCallback = {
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
                code: QrpcErrorCode.INVALID_RESPONSE,
                message: 'RPC return data format error.',
                origin: 'transport',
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
}

export type Remote<T> = {
    [K in keyof T as K extends string
        ? T[K] extends (...args: any[]) => any ? K : never
        : never]:
        T[K] extends (...args: infer A) => infer R
            ? (...args: A) => Promise<Awaited<R>>
            : never;
};

export class QrpcClientFactory {
    private readonly client: Qrpclient;
    private readonly rpcChannel: QrpcChannel;
    private readonly additionID: string;
    constructor(rpcChannel: QrpcChannel, additionID: string = 'default') {
        this.client = new Qrpclient(rpcChannel);
        this.rpcChannel = rpcChannel;
        this.additionID = additionID;
    }

    /** The underlying transport (channel). */
    public get transport(): QrpcChannel {
        return this.rpcChannel;
    }

    /** Whether the configured transport supports server push. */
    public get supportsServerPush(): boolean {
        return (this.rpcChannel as QrpcClientTransport).supportsServerPush === true;
    }

    /**
     * Expose a local service object so the server can push calls to it. Only
     * supported by bidirectional transports (WebSocket). Pass `methods` to
     * restrict which methods a remote server may invoke.
     */
    public expose<T>(service: T, options?: { methods?: string[] }): void {
        const channel = this.rpcChannel as QrpcClientTransport;
        if (typeof channel.onCall !== 'function') {
            throw new Error('The configured transport does not support server push.');
        }
        const allowedMethods = options?.methods ? new Set(options.methods) : undefined;
        const dispatcher = new qRPCServer<any>(service);
        channel.onCall(async (request: rpcRequest): Promise<rpcResponse> => {
            if (allowedMethods && !allowedMethods.has(request.method)) {
                return {
                    isErr: true,
                    error: {
                        code: QrpcErrorCode.FORBIDDEN,
                        message: `Server push method '${request.method}' is not allowed.`,
                        origin: 'remote',
                    },
                };
            }
            try {
                dispatcher.checkRequestType(request);
                return await dispatcher.parseMethod(request);
            } catch (e) {
                if (e instanceof QrpcError) {
                    return { isErr: true, error: { ...e.toInfo(), origin: 'remote' } };
                }
                return {
                    isErr: true,
                    error: {
                        code: QrpcErrorCode.INTERNAL_ERROR,
                        message: 'Error occours when handling push call.',
                        origin: 'remote',
                        data: serializationError(e),
                    },
                };
            }
        });

        if (typeof channel.onNotify === 'function') {
            channel.onNotify(async (request: rpcRequest): Promise<void> => {
                if (allowedMethods && !allowedMethods.has(request.method)) {
                    return;
                }
                try {
                    dispatcher.checkRequestType(request);
                    await dispatcher.parseMethod(request);
                } catch (e) {
                    // One-way notification: there is no result to return.
                }
            });
        }
    }

    /**
     * Strongly typed variant of {@link load}: methods are mapped to async
     * functions and non-function properties are excluded.
     */
    public loadRemote<T>(): Remote<T> {
        return this.load<Remote<T>>();
    }

    public load<T>(): T {
        return this.createProxy<T>(this.additionID);
    }

    /** Load a proxy bound to a different additionID (e.g. the task service). */
    public loadFor<T>(additionID: string): T {
        return this.createProxy<T>(additionID);
    }

    /** Convenience proxy for the built-in task service. */
    public tasks(): Remote<QrpcTaskService> {
        return this.createProxy<Remote<QrpcTaskService>>(QRPC_TASK_SERVICE);
    }

    /** Typed single call with per-call task/idempotency options. */
    public async call<T = any>(method: string, args: any[] = [], options?: QrpcSendOptions): Promise<T> {
        const res = await this.client.remoteCall(method, args, this.additionID, options);
        if (!res.isErr) {
            return res.data as T;
        }
        throw this.toError(res);
    }

    /** Like call(), but also returns the task id when task semantics are used. */
    public async callTask<T = any>(
        method: string,
        args: any[] = [],
        options?: QrpcSendOptions,
    ): Promise<{ taskId?: string; data: T }> {
        const res = await this.client.remoteCall(method, args, this.additionID, options);
        if (!res.isErr) {
            return { taskId: res.taskId, data: res.data as T };
        }
        throw this.toError(res);
    }

    private toError(res: rpcCallback): QrpcError {
        const info = res.remote?.error
            ?? res.local.error
            ?? {
                code: QrpcErrorCode.INTERNAL_ERROR,
                message: 'unexpect error.',
                origin: 'local' as const,
            };
        return new QrpcError(info, res.request.id);
    }

    private createProxy<T>(additionID: string): T {
        const methodCache = new Map<string, (...args: any[]) => Promise<any>>();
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

                const method = async (...args: any[]) => {
                    const res = await this.client.remoteCall(props, args, additionID);
                    if (!res.isErr) {
                        return res.data;
                    }
                    throw this.toError(res);
                };

                methodCache.set(props, method);
                return method;
            }
        }) as T;
    }
}
