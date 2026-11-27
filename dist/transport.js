"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.QrpcWsServer = exports.HttpServerTransport = exports.WebSocketChannel = exports.FetchChannel = void 0;
exports.createClientTransport = createClientTransport;
exports.createServerTransport = createServerTransport;
const fetch_1 = require("./local-channel/fetch");
Object.defineProperty(exports, "FetchChannel", { enumerable: true, get: function () { return fetch_1.FetchChannel; } });
const websocket_1 = require("./local-channel/websocket");
Object.defineProperty(exports, "WebSocketChannel", { enumerable: true, get: function () { return websocket_1.WebSocketChannel; } });
const httpServer_1 = require("./remote-channel/httpServer");
Object.defineProperty(exports, "HttpServerTransport", { enumerable: true, get: function () { return httpServer_1.HttpServerTransport; } });
const wsServer_1 = require("./remote-channel/wsServer");
Object.defineProperty(exports, "QrpcWsServer", { enumerable: true, get: function () { return wsServer_1.QrpcWsServer; } });
/**
 * Create a client transport by `type`. Both transports implement the same
 * {@link QrpcClientTransport} contract, so callers only choose the transport.
 */
function createClientTransport(options) {
    if (options.type === 'websocket') {
        return new websocket_1.WebSocketChannel(options.url, options);
    }
    return new fetch_1.FetchChannel(options.url, options);
}
/**
 * Create a server transport by `type`. Both transports implement the same
 * {@link QrpcServerTransport} contract; only WebSocket supports server push.
 */
function createServerTransport(qrpcServer, options) {
    if (options.type === 'websocket') {
        return new wsServer_1.QrpcWsServer(qrpcServer, options);
    }
    return new httpServer_1.HttpServerTransport(qrpcServer, options);
}
//# sourceMappingURL=transport.js.map