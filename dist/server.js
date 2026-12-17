"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __exportStar = (this && this.__exportStar) || function(m, exports) {
    for (var p in m) if (p !== "default" && !Object.prototype.hasOwnProperty.call(exports, p)) __createBinding(exports, m, p);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.createServerTransport = exports.TASK_DIGEST_VERSION = exports.taskDigestsEqual = exports.canonicalizeTaskArgs = exports.computeTaskDigest = exports.redactText = exports.sanitizeValue = exports.emitQrpcLog = exports.getPolicyAuditQueueStats = exports.validatePolicyOptions = exports.QrpcWsServer = exports.HttpServerTransport = exports.QrpcParser = exports.rpcErrorResponse = exports.dispatchRequest = exports.dispatchCall = exports.QrpcServiceRegistry = exports.httpStatusForError = exports.QrpcErrorCode = exports.QrpcError = exports.getRpcCallContext = exports.getRpcContext = exports.Server = exports.qRPCServer = void 0;
// Node.js server entry point.
var remote_1 = require("./remote");
Object.defineProperty(exports, "qRPCServer", { enumerable: true, get: function () { return remote_1.qRPCServer; } });
Object.defineProperty(exports, "Server", { enumerable: true, get: function () { return remote_1.qRPCServer; } });
Object.defineProperty(exports, "getRpcContext", { enumerable: true, get: function () { return remote_1.getRpcContext; } });
Object.defineProperty(exports, "getRpcCallContext", { enumerable: true, get: function () { return remote_1.getRpcCallContext; } });
var errors_1 = require("./errors");
Object.defineProperty(exports, "QrpcError", { enumerable: true, get: function () { return errors_1.QrpcError; } });
Object.defineProperty(exports, "QrpcErrorCode", { enumerable: true, get: function () { return errors_1.QrpcErrorCode; } });
Object.defineProperty(exports, "httpStatusForError", { enumerable: true, get: function () { return errors_1.httpStatusForError; } });
__exportStar(require("./tasks"), exports);
__exportStar(require("./metrics"), exports);
var registry_1 = require("./registry");
Object.defineProperty(exports, "QrpcServiceRegistry", { enumerable: true, get: function () { return registry_1.QrpcServiceRegistry; } });
var dispatch_1 = require("./remote-channel/dispatch");
Object.defineProperty(exports, "dispatchCall", { enumerable: true, get: function () { return dispatch_1.dispatchCall; } });
Object.defineProperty(exports, "dispatchRequest", { enumerable: true, get: function () { return dispatch_1.dispatchRequest; } });
Object.defineProperty(exports, "rpcErrorResponse", { enumerable: true, get: function () { return dispatch_1.rpcErrorResponse; } });
var qrpcParser_1 = require("./remote-channel/qrpcParser");
Object.defineProperty(exports, "QrpcParser", { enumerable: true, get: function () { return qrpcParser_1.QrpcParser; } });
var httpServer_1 = require("./remote-channel/httpServer");
Object.defineProperty(exports, "HttpServerTransport", { enumerable: true, get: function () { return httpServer_1.HttpServerTransport; } });
var wsServer_1 = require("./remote-channel/wsServer");
Object.defineProperty(exports, "QrpcWsServer", { enumerable: true, get: function () { return wsServer_1.QrpcWsServer; } });
var policy_1 = require("./policy");
Object.defineProperty(exports, "validatePolicyOptions", { enumerable: true, get: function () { return policy_1.validatePolicyOptions; } });
Object.defineProperty(exports, "getPolicyAuditQueueStats", { enumerable: true, get: function () { return policy_1.getPolicyAuditQueueStats; } });
var redaction_1 = require("./utils/redaction");
Object.defineProperty(exports, "emitQrpcLog", { enumerable: true, get: function () { return redaction_1.emitQrpcLog; } });
Object.defineProperty(exports, "sanitizeValue", { enumerable: true, get: function () { return redaction_1.sanitizeValue; } });
Object.defineProperty(exports, "redactText", { enumerable: true, get: function () { return redaction_1.redactText; } });
var taskDigest_1 = require("./utils/taskDigest");
Object.defineProperty(exports, "computeTaskDigest", { enumerable: true, get: function () { return taskDigest_1.computeTaskDigest; } });
Object.defineProperty(exports, "canonicalizeTaskArgs", { enumerable: true, get: function () { return taskDigest_1.canonicalizeTaskArgs; } });
Object.defineProperty(exports, "taskDigestsEqual", { enumerable: true, get: function () { return taskDigest_1.taskDigestsEqual; } });
Object.defineProperty(exports, "TASK_DIGEST_VERSION", { enumerable: true, get: function () { return taskDigest_1.TASK_DIGEST_VERSION; } });
var transport_server_1 = require("./transport-server");
Object.defineProperty(exports, "createServerTransport", { enumerable: true, get: function () { return transport_server_1.createServerTransport; } });
//# sourceMappingURL=server.js.map