"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.QrpcWsServer = exports.HttpServerTransport = void 0;
exports.createServerTransport = createServerTransport;
const httpServer_1 = require("./remote-channel/httpServer");
Object.defineProperty(exports, "HttpServerTransport", { enumerable: true, get: function () { return httpServer_1.HttpServerTransport; } });
const wsServer_1 = require("./remote-channel/wsServer");
Object.defineProperty(exports, "QrpcWsServer", { enumerable: true, get: function () { return wsServer_1.QrpcWsServer; } });
function createServerTransport(qrpcServer, options) {
    if (options.type === 'websocket') {
        return new wsServer_1.QrpcWsServer(qrpcServer, options);
    }
    return new httpServer_1.HttpServerTransport(qrpcServer, options);
}
//# sourceMappingURL=transport-server.js.map