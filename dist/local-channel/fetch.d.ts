import { QrpcClientTransport, rpcRequest, rpcResponse } from '../interfaces';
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
export declare class FetchChannel implements QrpcClientTransport {
    private readonly url;
    readonly type: "http";
    readonly supportsServerPush = false;
    private readonly mode;
    private readonly credentials;
    private readonly headers;
    private readonly timeout;
    private readonly signal?;
    private readonly fetchImpl?;
    constructor(url: string, options?: FetchChannelOptions);
    send(req: rpcRequest): Promise<rpcResponse>;
    private parseResponse;
}
//# sourceMappingURL=fetch.d.ts.map