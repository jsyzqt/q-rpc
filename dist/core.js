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
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __exportStar = (this && this.__exportStar) || function(m, exports) {
    for (var p in m) if (p !== "default" && !Object.prototype.hasOwnProperty.call(exports, p)) __createBinding(exports, m, p);
};
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.Server = exports.clientFactory = exports.createServerTransport = exports.createClientTransport = exports.WsFrame = exports.BinaryCodec = exports.TASK_DIGEST_VERSION = exports.taskDigestsEqual = exports.canonicalizeTaskArgs = exports.computeTaskDigest = exports.redactText = exports.sanitizeValue = exports.emitQrpcLog = exports.getPolicyAuditQueueStats = exports.validatePolicyOptions = exports.rpcErrorResponse = exports.dispatchRequest = exports.dispatchCall = exports.QrpcParser = exports.HttpServerTransport = exports.QrpcWsServer = exports.RemoteChannel = exports.WebSocketChannel = exports.FetchChannel = exports.ClientChannel = exports.QrpcServiceRegistry = void 0;
__exportStar(require("./local"), exports);
__exportStar(require("./remote"), exports);
__exportStar(require("./interfaces"), exports);
__exportStar(require("./errors"), exports);
__exportStar(require("./tasks"), exports);
__exportStar(require("./metrics"), exports);
var registry_1 = require("./registry");
Object.defineProperty(exports, "QrpcServiceRegistry", { enumerable: true, get: function () { return registry_1.QrpcServiceRegistry; } });
exports.ClientChannel = __importStar(require("./local-channel"));
var fetch_1 = require("./local-channel/fetch");
Object.defineProperty(exports, "FetchChannel", { enumerable: true, get: function () { return fetch_1.FetchChannel; } });
var websocket_1 = require("./local-channel/websocket");
Object.defineProperty(exports, "WebSocketChannel", { enumerable: true, get: function () { return websocket_1.WebSocketChannel; } });
exports.RemoteChannel = __importStar(require("./remote-channel"));
var wsServer_1 = require("./remote-channel/wsServer");
Object.defineProperty(exports, "QrpcWsServer", { enumerable: true, get: function () { return wsServer_1.QrpcWsServer; } });
var httpServer_1 = require("./remote-channel/httpServer");
Object.defineProperty(exports, "HttpServerTransport", { enumerable: true, get: function () { return httpServer_1.HttpServerTransport; } });
var qrpcParser_1 = require("./remote-channel/qrpcParser");
Object.defineProperty(exports, "QrpcParser", { enumerable: true, get: function () { return qrpcParser_1.QrpcParser; } });
var dispatch_1 = require("./remote-channel/dispatch");
Object.defineProperty(exports, "dispatchCall", { enumerable: true, get: function () { return dispatch_1.dispatchCall; } });
Object.defineProperty(exports, "dispatchRequest", { enumerable: true, get: function () { return dispatch_1.dispatchRequest; } });
Object.defineProperty(exports, "rpcErrorResponse", { enumerable: true, get: function () { return dispatch_1.rpcErrorResponse; } });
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
exports.BinaryCodec = __importStar(require("./utils/binaryCodec"));
exports.WsFrame = __importStar(require("./utils/wsFrame"));
var transport_1 = require("./transport");
Object.defineProperty(exports, "createClientTransport", { enumerable: true, get: function () { return transport_1.createClientTransport; } });
Object.defineProperty(exports, "createServerTransport", { enumerable: true, get: function () { return transport_1.createServerTransport; } });
var local_1 = require("./local");
Object.defineProperty(exports, "clientFactory", { enumerable: true, get: function () { return local_1.QrpcClientFactory; } });
var remote_1 = require("./remote");
Object.defineProperty(exports, "Server", { enumerable: true, get: function () { return remote_1.qRPCServer; } });
//# sourceMappingURL=core.js.map