import { rpcCallback, QrpcChannel, QrpcSendOptions } from './interfaces';
import { QrpcTaskService } from './tasks';
export declare class Qrpclient {
    private readonly rpcClientVersion;
    private readonly rpcChannel;
    constructor(rpcChannel: QrpcChannel);
    remoteCall(method: string, args: any[], additionID: string, options?: QrpcSendOptions): Promise<rpcCallback>;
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
    /** Load a proxy bound to a different additionID (e.g. the task service). */
    loadFor<T>(additionID: string): T;
    /** Convenience proxy for the built-in task service. */
    tasks(): Remote<QrpcTaskService>;
    /** Typed single call with per-call task/idempotency options. */
    call<T = any>(method: string, args?: any[], options?: QrpcSendOptions): Promise<T>;
    /** Like call(), but also returns the task id when task semantics are used. */
    callTask<T = any>(method: string, args?: any[], options?: QrpcSendOptions): Promise<{
        taskId?: string;
        data: T;
    }>;
    private toError;
    private createProxy;
}
//# sourceMappingURL=local.d.ts.map