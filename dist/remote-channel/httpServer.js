"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.HttpServerTransport = void 0;
const qrpcParser_1 = require("./qrpcParser");
/**
 * Server transport backed by HTTP. Exposes Express middleware that must be
 * mounted by the caller, e.g. `app.post('/rpc', transport.middleware)`. HTTP is
 * stateless, so it does not support server push.
 */
class HttpServerTransport {
    constructor(qrpcServer, options = {}) {
        this.type = 'http';
        this.supportsServerPush = false;
        this.middleware = qrpcParser_1.QrpcParser.rpc(qrpcServer, options.bodyParserOptions, options.multerOptions, options.dispatchOptions);
    }
    close(callback) {
        callback === null || callback === void 0 ? void 0 : callback();
    }
}
exports.HttpServerTransport = HttpServerTransport;
//# sourceMappingURL=httpServer.js.map