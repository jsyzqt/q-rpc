"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.FetchChannel = void 0;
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
        var _a, _b, _c;
        this.url = url;
        this.type = 'http';
        this.supportsServerPush = false;
        this.mode = (_a = options.mode) !== null && _a !== void 0 ? _a : 'auto';
        this.credentials = (_b = options.credentials) !== null && _b !== void 0 ? _b : 'same-origin';
        this.headers = (_c = options.headers) !== null && _c !== void 0 ? _c : {};
        this.fetchImpl = options.fetch;
    }
    async send(req) {
        var _a;
        const fetchImpl = (_a = this.fetchImpl) !== null && _a !== void 0 ? _a : (typeof fetch !== 'undefined' ? fetch : undefined);
        if (!fetchImpl) {
            throw new Error('FetchChannel requires a global fetch implementation (Node 18+ or a modern browser), or one passed via options.fetch.');
        }
        const { payload, binaries } = (0, binaryCodec_1.extractBinary)(req);
        delete payload.binary;
        if (this.mode === 'json' && binaries.length > 0) {
            throw new Error('FetchChannel mode "json" cannot send binary payloads. Use mode "auto" or "multipart".');
        }
        const useMultipart = this.mode === 'multipart' || (this.mode === 'auto' && binaries.length > 0);
        let res;
        if (useMultipart) {
            const form = new FormData();
            for (const item of binaries) {
                form.append(item.id, (0, binaryCodec_1.toBlob)(item.data), item.id);
            }
            form.append('rpc-json', JSON.stringify(payload));
            res = await fetchImpl(this.url, {
                method: 'POST',
                body: form,
                credentials: this.credentials,
                headers: this.headers,
            });
        }
        else {
            res = await fetchImpl(this.url, {
                method: 'POST',
                body: JSON.stringify(payload),
                credentials: this.credentials,
                headers: { 'Content-Type': 'application/json', ...this.headers },
            });
        }
        return this.parseResponse(res);
    }
    async parseResponse(res) {
        const contentType = res.headers.get('content-type') || '';
        if (contentType.includes('multipart/form-data')) {
            const form = await res.formData();
            const jsonText = form.get('rpc-json');
            const payload = typeof jsonText === 'string' ? JSON.parse(jsonText) : jsonText;
            const binaries = [];
            form.forEach((value, key) => {
                if (key === 'rpc-json') {
                    return;
                }
                binaries.push({ id: key, data: value });
            });
            return (0, binaryCodec_1.restoreBinary)(payload, binaries);
        }
        return (0, binaryCodec_1.restoreBinary)(await res.json(), []);
    }
}
exports.FetchChannel = FetchChannel;
//# sourceMappingURL=fetch.js.map