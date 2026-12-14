"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createServerTransport = exports.QrpcWsServer = exports.HttpServerTransport = exports.QrpcParser = exports.rpcErrorResponse = exports.dispatchRequest = exports.QrpcServiceRegistry = exports.httpStatusForError = exports.QrpcErrorCode = exports.QrpcError = exports.getRpcContext = exports.Server = exports.qRPCServer = void 0;
// Node.js server entry point.
var remote_1 = require("./remote");
Object.defineProperty(exports, "qRPCServer", { enumerable: true, get: function () { return remote_1.qRPCServer; } });
Object.defineProperty(exports, "Server", { enumerable: true, get: function () { return remote_1.qRPCServer; } });
Object.defineProperty(exports, "getRpcContext", { enumerable: true, get: function () { return remote_1.getRpcContext; } });
var errors_1 = require("./errors");
Object.defineProperty(exports, "QrpcError", { enumerable: true, get: function () { return errors_1.QrpcError; } });
Object.defineProperty(exports, "QrpcErrorCode", { enumerable: true, get: function () { return errors_1.QrpcErrorCode; } });
Object.defineProperty(exports, "httpStatusForError", { enumerable: true, get: function () { return errors_1.httpStatusForError; } });
var registry_1 = require("./registry");
Object.defineProperty(exports, "QrpcServiceRegistry", { enumerable: true, get: function () { return registry_1.QrpcServiceRegistry; } });
var dispatch_1 = require("./remote-channel/dispatch");
Object.defineProperty(exports, "dispatchRequest", { enumerable: true, get: function () { return dispatch_1.dispatchRequest; } });
Object.defineProperty(exports, "rpcErrorResponse", { enumerable: true, get: function () { return dispatch_1.rpcErrorResponse; } });
var qrpcParser_1 = require("./remote-channel/qrpcParser");
Object.defineProperty(exports, "QrpcParser", { enumerable: true, get: function () { return qrpcParser_1.QrpcParser; } });
var httpServer_1 = require("./remote-channel/httpServer");
Object.defineProperty(exports, "HttpServerTransport", { enumerable: true, get: function () { return httpServer_1.HttpServerTransport; } });
var wsServer_1 = require("./remote-channel/wsServer");
Object.defineProperty(exports, "QrpcWsServer", { enumerable: true, get: function () { return wsServer_1.QrpcWsServer; } });
var transport_server_1 = require("./transport-server");
Object.defineProperty(exports, "createServerTransport", { enumerable: true, get: function () { return transport_server_1.createServerTransport; } });
//# sourceMappingURL=server.js.map