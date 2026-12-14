import { rpcRequest, rpcResponse, QrpcChannel, QrpcClientTransport, QrpcSendOptions } from '../interfaces';
import { AxiosRequestConfig } from 'axios';
import { DummyProtocol } from './dummyProtocol';
/**
 * Legacy axios based channel. Supports JSON requests and multipart requests with
 * binary arguments, but cannot decode multipart responses. Use {@link FetchChannel}
 * when the server may return binary data.
 */
export declare class AxoisChannel implements QrpcClientTransport {
    private readonly remotePath;
    private readonly postMode;
    private readonly axiosOptions?;
    readonly type: 'http';
    readonly supportsServerPush = false;
    constructor(remotePath: string, postMode?: 'json' | 'multipart', axiosOptions?: AxiosRequestConfig | undefined);
    send(req: rpcRequest, options?: QrpcSendOptions): Promise<rpcResponse>;
    private buildCallHeaders;
    private parseResponse;
}
export declare class dummyChannel implements QrpcChannel {
    private readonly dummyProtocol;
    constructor(dummyProtocol: DummyProtocol);
    send(req: rpcRequest, options?: QrpcSendOptions): Promise<rpcResponse>;
}
//# sourceMappingURL=http.d.ts.map