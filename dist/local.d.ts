import { rpcCallback, QrpcChannel } from './interfaces';
export declare class Qrpclient {
    private readonly rpcClientVersion;
    private readonly rpcChannel;
    constructor(rpcChannel: QrpcChannel);
    remoteCall(method: string, args: any[], additionID: string): Promise<rpcCallback>;
}
export type Remote<T> = {
    [K in keyof T as K extends string ? T[K] extends (...args: any[]) => any ? K : never : never]: T[K] extends (...args: infer A) => infer R ? (...args: A) => Promise<Awaited<R>> : never;
};
export declare class QrpcClientFactory {
    private readonly client;
    private readonly rpcChannel;
    private readonly additionID;
    constructor(rpcChannel: QrpcChannel, additionID?: string);
    /** The underlying transport (channel). */
    get transport(): QrpcChannel;
    /** Whether the configured transport supports server push. */
    get supportsServerPush(): boolean;
    /**
     * Expose a local service object so the server can push calls to it. Only
     * supported by bidirectional transports (WebSocket). Pass `methods` to
     * restrict which methods a remote server may invoke.
     */
    expose<T>(service: T, options?: {
        methods?: string[];
    }): void;
    /**
     * Strongly typed variant of {@link load}: methods are mapped to async
     * functions and non-function properties are excluded.
     */
    loadRemote<T>(): Remote<T>;
    load<T>(): T;
}
//# sourceMappingURL=local.d.ts.map