import { QrpcClientTransport, QrpcSendOptions, rpcRequest, rpcResponse } from '../interfaces';
import { QrpcError, QrpcErrorCode } from '../errors';
import { extractBinary, restoreBinary, toBlob, QrpcBinaryItem, QrpcBinaryMeta } from '../utils/binaryCodec';

// Structural types so the emitted declarations do not depend on the DOM lib.
export interface QrpcAbortSignal {
    readonly aborted: boolean;
    addEventListener(type: 'abort', listener: () => void): void;
    removeEventListener(type: 'abort', listener: () => void): void;
}

export interface QrpcResponseHeaders {
    get(name: string): string | null;
}

export interface QrpcFormData {
    get(name: string): any;
    forEach(callback: (value: any, key: string) => void): void;
}

export interface QrpcResponse {
    readonly ok: boolean;
    readonly status: number;
    readonly statusText: string;
    readonly headers: QrpcResponseHeaders;
    text(): Promise<string>;
    json(): Promise<any>;
    formData(): Promise<QrpcFormData>;
}

export interface QrpcFetchInit {
    method?: string;
    body?: any;
    headers?: Record<string, string>;
    credentials?: 'omit' | 'same-origin' | 'include';
    signal?: QrpcAbortSignal;
}

export type QrpcFetch = (url: string, init?: QrpcFetchInit) => Promise<QrpcResponse>;

export interface FetchChannelOptions {
    /**
     * Request encoding.
     * - `auto` (default): use `multipart/form-data` when the request contains
     *   binary data, otherwise plain JSON.
     * - `json`: always send JSON (binary arguments are not supported).
     * - `multipart`: always send `multipart/form-data`.
     */
    mode?: 'auto' | 'json' | 'multipart';
    credentials?: 'omit' | 'same-origin' | 'include';
    headers?: Record<string, string>;
    /** Request timeout in ms (covers headers and body). Default: 30000; 0 disables it. */
    timeout?: number;
    /** Optional external abort signal. */
    signal?: QrpcAbortSignal;
    /** Inject a fetch implementation (e.g. for Node < 18). Defaults to global fetch. */
    fetch?: QrpcFetch;
}

/**
 * Transport channel built on the WHATWG Fetch API. Works in modern browsers and
 * Node 18+.
 *
 * Requests are sent as JSON or `multipart/form-data` (when binary arguments are
 * present), and responses are transparently decoded from either JSON or
 * `multipart/form-data`, enabling binary data to travel in both directions.
 */
export class FetchChannel implements QrpcClientTransport {
    public readonly type = 'http' as const;
    public readonly supportsServerPush = false;

    private readonly mode: 'auto' | 'json' | 'multipart';
    private readonly credentials: 'omit' | 'same-origin' | 'include';
    private readonly headers: Record<string, string>;
    private readonly timeout: number;
    private readonly signal?: QrpcAbortSignal;
    private readonly fetchImpl?: QrpcFetch;

    constructor(private readonly url: string, options: FetchChannelOptions = {}) {
        this.mode = options.mode ?? 'auto';
        this.credentials = options.credentials ?? 'same-origin';
        this.headers = options.headers ?? {};
        this.timeout = options.timeout ?? 30000;
        this.signal = options.signal;
        this.fetchImpl = options.fetch;
    }

    public async send(req: rpcRequest, options?: QrpcSendOptions): Promise<rpcResponse> {
        const fetchImpl = this.fetchImpl
            ?? (typeof fetch !== 'undefined' ? (fetch as unknown as QrpcFetch) : undefined);
        if (!fetchImpl) {
            throw new Error('FetchChannel requires a global fetch implementation (Node 18+ or a modern browser), or one passed via options.fetch.');
        }

        const callHeaders = this.buildCallHeaders(options);
        const { payload, binaries } = extractBinary(req);

        if (this.mode === 'json' && binaries.length > 0) {
            throw new Error('FetchChannel mode "json" cannot send binary payloads. Use mode "auto" or "multipart".');
        }

        const useMultipart = this.mode === 'multipart' || (this.mode === 'auto' && binaries.length > 0);

        const controller = new AbortController();
        let timedOut = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        if (this.timeout > 0) {
            timer = setTimeout(() => {
                timedOut = true;
                controller.abort();
            }, this.timeout);
        }

        const onExternalAbort = () => controller.abort();
        if (this.signal) {
            if (this.signal.aborted) {
                controller.abort();
            } else {
                this.signal.addEventListener('abort', onExternalAbort);
            }
        }

        try {
            let res: QrpcResponse;
            if (useMultipart) {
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
                res = await fetchImpl(this.url, {
                    method: 'POST',
                    body: form,
                    credentials: this.credentials,
                    headers: { ...this.headers, ...callHeaders },
                    signal: controller.signal as unknown as QrpcAbortSignal,
                });
            } else {
                res = await fetchImpl(this.url, {
                    method: 'POST',
                    body: JSON.stringify(payload),
                    credentials: this.credentials,
                    headers: { 'Content-Type': 'application/json', ...this.headers, ...callHeaders },
                    signal: controller.signal as unknown as QrpcAbortSignal,
                });
            }

            return await this.parseResponse(res);
        } catch (e) {
            if (timedOut) {
                throw new QrpcError({
                    code: QrpcErrorCode.TIMEOUT,
                    message: `Fetch RPC timeout after ${this.timeout}ms.`,
                    origin: 'transport',
                });
            }
            if (this.signal?.aborted) {
                throw new QrpcError({
                    code: QrpcErrorCode.CONNECTION_CLOSED,
                    message: 'Fetch request aborted.',
                    origin: 'transport',
                });
            }
            if (e instanceof QrpcError) {
                throw e;
            }
            throw new QrpcError({
                code: QrpcErrorCode.CONNECTION_FAILED,
                message: (e as any)?.message ?? String(e),
                origin: 'transport',
            });
        } finally {
            if (timer) {
                clearTimeout(timer);
            }
            if (this.signal) {
                this.signal.removeEventListener('abort', onExternalAbort);
            }
        }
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

    private async parseResponse(res: QrpcResponse): Promise<rpcResponse> {
        const contentType = res.headers?.get?.('content-type') || '';

        if (contentType.includes('multipart/form-data')) {
            const form = await res.formData();
            const jsonText = form.get('rpc-json');
            const payload = typeof jsonText === 'string' ? JSON.parse(jsonText) : jsonText;

            const metaText = form.get('rpc-meta');
            const metaList: Array<QrpcBinaryMeta & { id: string }> = typeof metaText === 'string' ? JSON.parse(metaText) : [];
            const metaById = new Map<string, QrpcBinaryMeta>();
            for (const meta of metaList) {
                if (meta && meta.id) {
                    metaById.set(meta.id, meta);
                }
            }

            const entries: [string, any][] = [];
            form.forEach((value, key) => {
                if (key !== 'rpc-json' && key !== 'rpc-meta') {
                    entries.push([key, value]);
                }
            });

            const binaries: QrpcBinaryItem[] = [];
            for (const [key, value] of entries) {
                const data = (typeof Blob !== 'undefined' && value instanceof Blob)
                    ? await value.arrayBuffer()
                    : value;
                binaries.push({ id: key, data, meta: metaById.get(key) });
            }

            return restoreBinary(payload, binaries) as rpcResponse;
        }

        let raw = '';
        try {
            raw = await res.text();
        } catch (e) {
            raw = '';
        }

        let payload: any;
        if (raw) {
            try {
                payload = JSON.parse(raw);
            } catch (e) {
                payload = undefined;
            }
        }

        // RPC errors are returned with an HTTP error status but still carry a
        // structured body; parse it before treating the response as a failure.
        if (payload && typeof payload.isErr === 'boolean') {
            return restoreBinary(payload, []) as rpcResponse;
        }

        if (!res.ok) {
            const detail = raw ? `: ${raw.slice(0, 200)}` : '';
            throw new QrpcError({
                code: QrpcErrorCode.HTTP_ERROR,
                message: `HTTP ${res.status} ${res.statusText}${detail}`.trim(),
                origin: 'transport',
            });
        }

        return restoreBinary(payload, []) as rpcResponse;
    }
}
