import { QrpcClientTransport, rpcRequest, rpcResponse } from '../interfaces';
import { extractBinary, restoreBinary, toBlob, QrpcBinaryItem } from '../utils/binaryCodec';

export interface FetchChannelOptions {
    /**
     * Request encoding.
     * - `auto` (default): use `multipart/form-data` when the request contains
     *   binary data, otherwise plain JSON.
     * - `json`: always send JSON (binary arguments are not supported).
     * - `multipart`: always send `multipart/form-data`.
     */
    mode?: 'auto' | 'json' | 'multipart';
    credentials?: RequestCredentials;
    headers?: Record<string, string>;
    /** Request timeout in ms (covers headers and body). Default: 30000; 0 disables it. */
    timeout?: number;
    /** Optional external abort signal. */
    signal?: AbortSignal;
    /** Inject a fetch implementation (e.g. for Node < 18). Defaults to global fetch. */
    fetch?: typeof fetch;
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
    private readonly credentials: RequestCredentials;
    private readonly headers: Record<string, string>;
    private readonly timeout: number;
    private readonly signal?: AbortSignal;
    private readonly fetchImpl?: typeof fetch;

    constructor(private readonly url: string, options: FetchChannelOptions = {}) {
        this.mode = options.mode ?? 'auto';
        this.credentials = options.credentials ?? 'same-origin';
        this.headers = options.headers ?? {};
        this.timeout = options.timeout ?? 30000;
        this.signal = options.signal;
        this.fetchImpl = options.fetch;
    }

    public async send(req: rpcRequest): Promise<rpcResponse> {
        const fetchImpl = this.fetchImpl ?? (typeof fetch !== 'undefined' ? fetch : undefined);
        if (!fetchImpl) {
            throw new Error('FetchChannel requires a global fetch implementation (Node 18+ or a modern browser), or one passed via options.fetch.');
        }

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
            let res: Response;
            if (useMultipart) {
                const form = new FormData();
                for (const item of binaries) {
                    form.append(item.id, toBlob(item.data), item.id);
                }
                form.append('rpc-json', JSON.stringify(payload));
                res = await fetchImpl(this.url, {
                    method: 'POST',
                    body: form,
                    credentials: this.credentials,
                    headers: this.headers,
                    signal: controller.signal,
                });
            } else {
                res = await fetchImpl(this.url, {
                    method: 'POST',
                    body: JSON.stringify(payload),
                    credentials: this.credentials,
                    headers: { 'Content-Type': 'application/json', ...this.headers },
                    signal: controller.signal,
                });
            }

            return await this.parseResponse(res);
        } catch (e) {
            if (timedOut) {
                throw new Error(`Fetch RPC timeout after ${this.timeout}ms.`);
            }
            throw e;
        } finally {
            if (timer) {
                clearTimeout(timer);
            }
            if (this.signal) {
                this.signal.removeEventListener('abort', onExternalAbort);
            }
        }
    }

    private async parseResponse(res: Response): Promise<rpcResponse> {
        if (!res.ok) {
            let detail = '';
            try {
                detail = (await res.text()).slice(0, 200);
            } catch (e) {
                // ignore body read errors
            }
            throw new Error(`HTTP ${res.status} ${res.statusText}${detail ? `: ${detail}` : ''}`.trim());
        }

        const contentType = res.headers.get('content-type') || '';

        if (contentType.includes('multipart/form-data')) {
            const form = await res.formData();
            const jsonText = form.get('rpc-json');
            const payload = typeof jsonText === 'string' ? JSON.parse(jsonText) : jsonText;

            const binaries: QrpcBinaryItem[] = [];
            form.forEach((value, key) => {
                if (key === 'rpc-json') {
                    return;
                }
                binaries.push({ id: key, data: value });
            });

            return restoreBinary(payload, binaries) as rpcResponse;
        }

        return restoreBinary(await res.json(), []) as rpcResponse;
    }
}
