"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.dummyChannel = exports.AxoisChannel = void 0;
const axios_1 = __importDefault(require("axios"));
const binaryCodec_1 = require("../utils/binaryCodec");
/**
 * Legacy axios based channel. Supports JSON requests and multipart requests with
 * binary arguments, but cannot decode multipart responses. Use {@link FetchChannel}
 * when the server may return binary data.
 */
class AxoisChannel {
    constructor(remotePath, postMode = 'json', axiosOptions) {
        this.remotePath = remotePath;
        this.postMode = postMode;
        this.axiosOptions = axiosOptions;
        this.type = 'http';
        this.supportsServerPush = false;
    }
    async send(req) {
        const { payload, binaries } = (0, binaryCodec_1.extractBinary)(req);
        delete payload.binary;
        if (this.postMode == 'multipart') {
            const form = new FormData();
            for (const item of binaries) {
                form.append(item.id, (0, binaryCodec_1.toBlob)(item.data), item.id);
            }
            form.append('rpc-json', JSON.stringify(payload));
            const res = await axios_1.default.post(this.remotePath, form, this.axiosOptions);
            return this.parseResponse(res);
        }
        const res = await axios_1.default.post(this.remotePath, payload, {
            headers: { 'mjRPCClient': req.mjRPCClient },
            withCredentials: true,
            ...this.axiosOptions,
        });
        return this.parseResponse(res);
    }
    parseResponse(res) {
        var _a, _b;
        const contentType = String((_b = (_a = res.headers) === null || _a === void 0 ? void 0 : _a['content-type']) !== null && _b !== void 0 ? _b : '');
        if (contentType.includes('multipart/form-data')) {
            throw new Error('AxoisChannel cannot decode multipart response bodies. Use FetchChannel to receive binary return values.');
        }
        return (0, binaryCodec_1.restoreBinary)(res.data, []);
    }
}
exports.AxoisChannel = AxoisChannel;
class dummyChannel {
    constructor(dummyProtocol) {
        this.dummyProtocol = dummyProtocol;
    }
    async send(req) {
        return this.dummyProtocol.send(req);
    }
}
exports.dummyChannel = dummyChannel;
//# sourceMappingURL=http.js.map