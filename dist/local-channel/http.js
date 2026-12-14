"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.dummyChannel = exports.AxoisChannel = void 0;
const errors_1 = require("../errors");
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
        if (this.postMode == 'multipart') {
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
            const res = await axios_1.default.post(this.remotePath, form, {
                validateStatus: () => true,
                ...this.axiosOptions,
            });
            return this.parseResponse(res);
        }
        const res = await axios_1.default.post(this.remotePath, payload, {
            headers: { 'mjRPCClient': req.mjRPCClient },
            withCredentials: true,
            validateStatus: () => true,
            ...this.axiosOptions,
        });
        return this.parseResponse(res);
    }
    parseResponse(res) {
        var _a;
        var _b;
        const contentType = String((_b = (_a = res.headers) === null || _a === void 0 ? void 0 : _a['content-type']) !== null && _b !== void 0 ? _b : '');
        if (contentType.includes('multipart/form-data')) {
            throw new errors_1.QrpcError({
                code: errors_1.QrpcErrorCode.INVALID_RESPONSE,
                message: 'AxoisChannel cannot decode multipart response bodies. Use FetchChannel to receive binary return values.',
                origin: 'transport',
            });
        }
        const data = res.data;
        if (data && typeof data.isErr === 'boolean') {
            return (0, binaryCodec_1.restoreBinary)(data, []);
        }
        if (res.status < 200 || res.status >= 300) {
            throw new errors_1.QrpcError({
                code: errors_1.QrpcErrorCode.HTTP_ERROR,
                message: `HTTP ${res.status} ${res.statusText}`,
                origin: 'transport',
            });
        }
        return (0, binaryCodec_1.restoreBinary)(data, []);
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