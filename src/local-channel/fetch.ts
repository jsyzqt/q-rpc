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
    private readonly fetchImpl?: typeof fetch;

    constructor(private readonly url: string, options: FetchChannelOptions = {}) {
        this.mode = options.mode ?? 'auto';
        this.credentials = options.credentials ?? 'same-origin';
        this.headers = options.headers ?? {};
        this.fetchImpl = options.fetch;
    }

    public async send(req: rpcRequest): Promise<rpcResponse> {
        const fetchImpl = this.fetchImpl ?? (typeof fetch !== 'undefined' ? fetch : undefined);
        if (!fetchImpl) {
            throw new Error('FetchChannel requires a global fetch implementation (Node 18+ or a modern browser), or one passed via options.fetch.');
        }

        const { payload, binaries } = extractBinary(req);
        delete payload.binary;

        if (this.mode === 'json' && binaries.length > 0) {
            throw new Error('FetchChannel mode "json" cannot send binary payloads. Use mode "auto" or "multipart".');
        }

        const useMultipart = this.mode === 'multipart' || (this.mode === 'auto' && binaries.length > 0);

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
            });
        } else {
            res = await fetchImpl(this.url, {
                method: 'POST',
                body: JSON.stringify(payload),
                credentials: this.credentials,
                headers: { 'Content-Type': 'application/json', ...this.headers },
            });
        }

        return this.parseResponse(res);
    }

    private async parseResponse(res: Response): Promise<rpcResponse> {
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
