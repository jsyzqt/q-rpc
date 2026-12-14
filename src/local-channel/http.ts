import { rpcRequest, rpcResponse, QrpcChannel, QrpcClientTransport, QrpcSendOptions } from '../interfaces';
import { QrpcError, QrpcErrorCode } from '../errors';
import axios, { AxiosRequestConfig, AxiosResponse } from 'axios';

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

    constructor(private readonly remotePath: string, private readonly postMode: 'json' | 'multipart' = 'json', private readonly axiosOptions?: AxiosRequestConfig) { }

    public async send(req: rpcRequest, options?: QrpcSendOptions): Promise<rpcResponse> {
        const { payload, binaries } = extractBinary(req);
        const callHeaders = this.buildCallHeaders(options);

        if (this.postMode == 'multipart') {
            const form = new FormData();

            for (const item of binaries) {
                form.append(item.id, toBlob(item.data), item.id);
            }
            if (binaries.length > 0) {
                form.append('rpc-meta', JSON.stringify(binaries.map(item => ({
                    id: item.id,
                    ...(item.meta ?? {}),
                }))));
            }
            form.append('rpc-json', JSON.stringify(payload));

            const res = await axios.post(this.remotePath, form, {
                validateStatus: () => true,
                ...this.axiosOptions,
                headers: {
                    ...(this.axiosOptions?.headers as any),
                    ...callHeaders,
                },
            });
            return this.parseResponse(res);
        }

        const res = await axios.post(this.remotePath, payload, {
            withCredentials: true,
            ...this.axiosOptions,
            validateStatus: () => true,
            headers: {
                'mjRPCClient': req.mjRPCClient,
                ...(this.axiosOptions?.headers as any),
                ...callHeaders,
            },
        });
        return this.parseResponse(res);
    }

    private buildCallHeaders(options?: QrpcSendOptions): Record<string, string> {
        const headers: Record<string, string> = {};
        if (options?.idempotencyKey) {
            headers['x-qrpc-idempotency-key'] = options.idempotencyKey;
        }
        if (options?.taskId) {
            headers['x-qrpc-task-id'] = options.taskId;
        }
        if (options?.deadline !== undefined) {
            headers['x-qrpc-deadline'] = String(options.deadline);
        }
        if (options?.meta) {
            headers['x-qrpc-meta'] = JSON.stringify(options.meta);
        }
        return headers;
    }

    private parseResponse(res: AxiosResponse): rpcResponse {
        const contentType = String(res.headers?.['content-type'] ?? '');
        if (contentType.includes('multipart/form-data')) {
            throw new QrpcError({
                code: QrpcErrorCode.INVALID_RESPONSE,
                message: 'AxoisChannel cannot decode multipart response bodies. Use FetchChannel to receive binary return values.',
                origin: 'transport',
            });
        }

        const data = res.data;
        if (data && typeof data.isErr === 'boolean') {
            return restoreBinary(data, []) as rpcResponse;
        }

        if (res.status < 200 || res.status >= 300) {
            throw new QrpcError({
                code: QrpcErrorCode.HTTP_ERROR,
                message: `HTTP ${res.status} ${res.statusText}`,
                origin: 'transport',
            });
        }

        return restoreBinary(data, []) as rpcResponse;
    }
}

export class dummyChannel implements QrpcChannel {
    constructor(private readonly dummyProtocol: DummyProtocol) { }

    public async send(req: rpcRequest, options?: QrpcSendOptions): Promise<rpcResponse> {
        return this.dummyProtocol.send(req);
    }
}
