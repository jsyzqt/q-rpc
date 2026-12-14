import { rpcCallback, rpcRequest, rpcResponse, QrpcChannel, QrpcClientTransport } from './interfaces';

import { qRPCServer } from './remote';
import { getUniqueID } from './utils/random-id';
import { serializationError } from './utils/serializationError';

export class Qrpclient {
    private readonly rpcClientVersion = '0.1b';
    private readonly rpcChannel: QrpcChannel;

    constructor(rpcChannel: QrpcChannel) {
        this.rpcChannel = rpcChannel;
    }

    public async remoteCall(method: string, args: any[], additionID: string): Promise<rpcCallback> {

        const reqData: rpcRequest = {
            mjRPCClient: this.rpcClientVersion,
            method: method,
            args: args,
            additionID: additionID,
            id: getUniqueID(),
        };

        let data: rpcResponse;
        try {
            data = await this.rpcChannel.send(reqData);
        } catch (e) {
            return {
                isErr: true,
                local: {
                    isErr: true,
                    errCode: 0,
                    errMsg: serializationError(e),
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
        } else {
            result.isErr = true;
            result.data = data.remoteThrowed;
        }

        return result;
    }
}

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
                    errCode: 403,
                    errMsg: `Server push method '${request.method}' is not allowed.`,
                };
            }
            try {
                dispatcher.checkRequestType(request);
                return await dispatcher.parseMethod(request);
            } catch (e) {
                return {
                    isErr: true,
                    errCode: 1,
                    errMsg: 'Error occours when handling push call.',
                    remoteThrowed: serializationError(e),
                };
            }
        });
    }

    public load<T>(): T {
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
                    const res = await this.client.remoteCall(props, args, this.additionID);
                    if (!res.isErr) {
                        return res.data;
                    }
                    else if (res.remote !== undefined && res.remote.isErr) {
                        const remote = res.remote;
                        let remoteErr = new Error();

                        if (remote.remoteThrowed) {
                            let parsed: any;
                            try {
                                parsed = JSON.parse(remote.remoteThrowed);
                            } catch (e) {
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
                                remoteErr.remoteThrowdError = parsed.message ?? remote.remoteThrowed;
                            } else {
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
                            let errorData: any;
                            if (typeof res.local.errMsg === 'string') {
                                try {
                                    errorData = JSON.parse(res.local.errMsg);
                                } catch (e) {
                                    errorData = { errorMsg: res.local.errMsg };
                                }
                            } else {
                                errorData = res.local.errMsg;
                            }
                            if (typeof errorData === 'string') {
                                errorData = { errorMsg: errorData };
                            }
                            throw Object.assign(new Error(), errorData)
                        } else {
                            throw new Error('unexpect error.')
                        }
                    }
                };

                methodCache.set(props, method);
                return method;
            }
        }) as T;
    }
}
