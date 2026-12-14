"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.FetchChannel = void 0;
const errors_1 = require("../errors");
const binaryCodec_1 = require("../utils/binaryCodec");
/**
 * Transport channel built on the WHATWG Fetch API. Works in modern browsers and
 * Node 18+.
 *
 * Requests are sent as JSON or `multipart/form-data` (when binary arguments are
 * present), and responses are transparently decoded from either JSON or
 * `multipart/form-data`, enabling binary data to travel in both directions.
 */
class FetchChannel {
    constructor(url, options = {}) {
        var _a, _b, _c, _d;
        this.url = url;
        this.type = 'http';
        this.supportsServerPush = false;
        this.mode = (_a = options.mode) !== null && _a !== void 0 ? _a : 'auto';
        this.credentials = (_b = options.credentials) !== null && _b !== void 0 ? _b : 'same-origin';
        this.headers = (_c = options.headers) !== null && _c !== void 0 ? _c : {};
        this.timeout = (_d = options.timeout) !== null && _d !== void 0 ? _d : 30000;
        this.signal = options.signal;
        this.fetchImpl = options.fetch;
    }
    async send(req, options) {
        var _a;
        var _b, _c;
        const fetchImpl = (_b = this.fetchImpl) !== null && _b !== void 0 ? _b : (typeof fetch !== 'undefined' ? fetch : undefined);
        if (!fetchImpl) {
            throw new Error('FetchChannel requires a global fetch implementation (Node 18+ or a modern browser), or one passed via options.fetch.');
        }
        const callHeaders = this.buildCallHeaders(options);
        const { payload, binaries } = (0, binaryCodec_1.extractBinary)(req);
        if (this.mode === 'json' && binaries.length > 0) {
            throw new Error('FetchChannel mode "json" cannot send binary payloads. Use mode "auto" or "multipart".');
        }
        const useMultipart = this.mode === 'multipart' || (this.mode === 'auto' && binaries.length > 0);
        const controller = new AbortController();
        let timedOut = false;
        let timer;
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
            }
            else {
                this.signal.addEventListener('abort', onExternalAbort);
            }
        }
        try {
            let res;
            if (useMultipart) {
                const form = new FormData();
                for (const item of binaries) {
                    form.append(item.id, (0, binaryCodec_1.toBlob)(item.data), item.id);
                }
                if (binaries.length > 0) {
                    form.append('rpc-meta', JSON.stringify(binaries.map(item => { var _a; return ({
                        id: item.id,
                        ...((_a = item.meta) !== null && _a !== void 0 ? _a : {}),
                    }); })));
                }
                form.append('rpc-json', JSON.stringify(payload));
                res = await fetchImpl(this.url, {
                    method: 'POST',
                    body: form,
                    credentials: this.credentials,
                    headers: { ...this.headers, ...callHeaders },
                    signal: controller.signal,
                });
            }
            else {
                res = await fetchImpl(this.url, {
                    method: 'POST',
                    body: JSON.stringify(payload),
                    credentials: this.credentials,
                    headers: { 'Content-Type': 'application/json', ...this.headers, ...callHeaders },
                    signal: controller.signal,
                });
            }
            return await this.parseResponse(res);
        }
        catch (e) {
            if (timedOut) {
                throw new errors_1.QrpcError({
                    code: errors_1.QrpcErrorCode.TIMEOUT,
                    message: `Fetch RPC timeout after ${this.timeout}ms.`,
                    origin: 'transport',
                });
            }
            if ((_a = this.signal) === null || _a === void 0 ? void 0 : _a.aborted) {
                throw new errors_1.QrpcError({
                    code: errors_1.QrpcErrorCode.CONNECTION_CLOSED,
                    message: 'Fetch request aborted.',
                    origin: 'transport',
                });
            }
            if (e instanceof errors_1.QrpcError) {
                throw e;
            }
            throw new errors_1.QrpcError({
                code: errors_1.QrpcErrorCode.CONNECTION_FAILED,
                message: (_c = e === null || e === void 0 ? void 0 : e.message) !== null && _c !== void 0 ? _c : String(e),
                origin: 'transport',
            });
        }
        finally {
            if (timer) {
                clearTimeout(timer);
            }
            if (this.signal) {
                this.signal.removeEventListener('abort', onExternalAbort);
            }
        }
    }
    buildCallHeaders(options) {
        const headers = {};
        if (options === null || options === void 0 ? void 0 : options.idempotencyKey) {
            headers['x-qrpc-idempotency-key'] = options.idempotencyKey;
        }
        if (options === null || options === void 0 ? void 0 : options.taskId) {
            headers['x-qrpc-task-id'] = options.taskId;
        }
        if ((options === null || options === void 0 ? void 0 : options.deadline) !== undefined) {
            headers['x-qrpc-deadline'] = String(options.deadline);
        }
        if (options === null || options === void 0 ? void 0 : options.meta) {
            headers['x-qrpc-meta'] = JSON.stringify(options.meta);
        }
        return headers;
    }
    async parseResponse(res) {
        var _a, _b;
        const contentType = ((_b = (_a = res.headers) === null || _a === void 0 ? void 0 : _a.get) === null || _b === void 0 ? void 0 : _b.call(_a, 'content-type')) || '';
        if (contentType.includes('multipart/form-data')) {
            const form = await res.formData();
            const jsonText = form.get('rpc-json');
            const payload = typeof jsonText === 'string' ? JSON.parse(jsonText) : jsonText;
            const metaText = form.get('rpc-meta');
            const metaList = typeof metaText === 'string' ? JSON.parse(metaText) : [];
            const metaById = new Map();
            for (const meta of metaList) {
                if (meta && meta.id) {
                    metaById.set(meta.id, meta);
                }
            }
            const entries = [];
            form.forEach((value, key) => {
                if (key !== 'rpc-json' && key !== 'rpc-meta') {
                    entries.push([key, value]);
                }
            });
            const binaries = [];
            for (const [key, value] of entries) {
                const data = (typeof Blob !== 'undefined' && value instanceof Blob)
                    ? await value.arrayBuffer()
                    : value;
                binaries.push({ id: key, data, meta: metaById.get(key) });
            }
            return (0, binaryCodec_1.restoreBinary)(payload, binaries);
        }
        let raw = '';
        try {
            raw = await res.text();
        }
        catch (e) {
            raw = '';
        }
        let payload;
        if (raw) {
            try {
                payload = JSON.parse(raw);
            }
            catch (e) {
                payload = undefined;
            }
        }
        // RPC errors are returned with an HTTP error status but still carry a
        // structured body; parse it before treating the response as a failure.
        if (payload && typeof payload.isErr === 'boolean') {
            return (0, binaryCodec_1.restoreBinary)(payload, []);
        }
        if (!res.ok) {
            const detail = raw ? `: ${raw.slice(0, 200)}` : '';
            throw new errors_1.QrpcError({
                code: errors_1.QrpcErrorCode.HTTP_ERROR,
                message: `HTTP ${res.status} ${res.statusText}${detail}`.trim(),
                origin: 'transport',
            });
        }
        return (0, binaryCodec_1.restoreBinary)(payload, []);
    }
}
exports.FetchChannel = FetchChannel;
//# sourceMappingURL=fetch.js.map