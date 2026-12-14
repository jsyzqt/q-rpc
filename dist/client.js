"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createClientTransport = exports.DummyProtocol = exports.dummyChannel = exports.AxoisChannel = exports.WebSocketChannel = exports.FetchChannel = exports.QrpcErrorCode = exports.QrpcError = exports.clientFactory = exports.QrpcClientFactory = exports.Qrpclient = void 0;
// Browser-friendly client entry point. Must not import server transports.
var local_1 = require("./local");
Object.defineProperty(exports, "Qrpclient", { enumerable: true, get: function () { return local_1.Qrpclient; } });
Object.defineProperty(exports, "QrpcClientFactory", { enumerable: true, get: function () { return local_1.QrpcClientFactory; } });
Object.defineProperty(exports, "clientFactory", { enumerable: true, get: function () { return local_1.QrpcClientFactory; } });
var errors_1 = require("./errors");
Object.defineProperty(exports, "QrpcError", { enumerable: true, get: function () { return errors_1.QrpcError; } });
Object.defineProperty(exports, "QrpcErrorCode", { enumerable: true, get: function () { return errors_1.QrpcErrorCode; } });
var fetch_1 = require("./local-channel/fetch");
Object.defineProperty(exports, "FetchChannel", { enumerable: true, get: function () { return fetch_1.FetchChannel; } });
var websocket_1 = require("./local-channel/websocket");
Object.defineProperty(exports, "WebSocketChannel", { enumerable: true, get: function () { return websocket_1.WebSocketChannel; } });
var http_1 = require("./local-channel/http");
Object.defineProperty(exports, "AxoisChannel", { enumerable: true, get: function () { return http_1.AxoisChannel; } });
Object.defineProperty(exports, "dummyChannel", { enumerable: true, get: function () { return http_1.dummyChannel; } });
var dummyProtocol_1 = require("./local-channel/dummyProtocol");
Object.defineProperty(exports, "DummyProtocol", { enumerable: true, get: function () { return dummyProtocol_1.DummyProtocol; } });
var transport_client_1 = require("./transport-client");
Object.defineProperty(exports, "createClientTransport", { enumerable: true, get: function () { return transport_client_1.createClientTransport; } });
//# sourceMappingURL=client.js.map