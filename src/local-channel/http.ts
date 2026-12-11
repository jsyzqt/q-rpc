import { rpcRequest, rpcResponse, QrpcChannel, QrpcClientTransport } from '../interfaces';
import axios from 'axios';

import { extractBinary, restoreBinary, toBlob } from '../utils/binaryCodec';

import { DummyProtocol } from './dummyProtocol';

/**
 * Legacy axios based channel. Supports JSON requests and multipart requests with
 * binary arguments, but cannot decode multipart responses. Use {@link FetchChannel}
 * when the server may return binary data.
 */
export class AxoisChannel implements QrpcClientTransport {
    public readonly type = 'http' as const;
    public readonly supportsServerPush = false;

    constructor(private readonly remotePath: string, private readonly postMode: 'json' | 'multipart' = 'json', private readonly axiosOptions?: axios.AxiosRequestConfig) { }

    public async send(req: rpcRequest): Promise<rpcResponse> {
        const { payload, binaries } = extractBinary(req);
        delete payload.binary;

        if (this.postMode == 'multipart') {
            const form = new FormData();

            for (const item of binaries) {
                form.append(item.id, toBlob(item.data), item.id);
            }
            form.append('rpc-json', JSON.stringify(payload));

            const res = await axios.post(this.remotePath, form, this.axiosOptions);
            return this.parseResponse(res);
        }

        const res = await axios.post(this.remotePath, payload, {
            headers: { 'mjRPCClient': req.mjRPCClient },
            withCredentials: true,
            ...this.axiosOptions,
        });
        return this.parseResponse(res);
    }

    private parseResponse(res: axios.AxiosResponse): rpcResponse {
        const contentType = String(res.headers?.['content-type'] ?? '');
        if (contentType.includes('multipart/form-data')) {
            throw new Error('AxoisChannel cannot decode multipart response bodies. Use FetchChannel to receive binary return values.');
        }
        return restoreBinary(res.data, []) as rpcResponse;
    }
}

export class dummyChannel implements QrpcChannel {
    constructor(private readonly dummyProtocol: DummyProtocol) { }

    public async send(req: rpcRequest): Promise<rpcResponse> {
        return this.dummyProtocol.send(req);
    }
}
