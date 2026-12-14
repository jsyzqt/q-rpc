import { QrpcClientTransport, QrpcSendOptions, rpcRequest, rpcResponse } from '../interfaces';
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
export declare class FetchChannel implements QrpcClientTransport {
    private readonly url;
    readonly type: 'http';
    readonly supportsServerPush = false;
    private readonly mode;
    private readonly credentials;
    private readonly headers;
    private readonly timeout;
    private readonly signal?;
    private readonly fetchImpl?;
    constructor(url: string, options?: FetchChannelOptions);
    send(req: rpcRequest, options?: QrpcSendOptions): Promise<rpcResponse>;
    private buildCallHeaders;
    private parseResponse;
}
//# sourceMappingURL=fetch.d.ts.map