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
exports.toUint8Array = exports.decodeFrame = exports.encodeFrame = exports.BINARY_PLACEHOLDER_PREFIX = exports.WsFrame = exports.BinaryCodec = void 0;
// Environment-agnostic protocol: message types, error model, binary codec and frame codec.
__exportStar(require("./interfaces"), exports);
__exportStar(require("./errors"), exports);
exports.BinaryCodec = __importStar(require("./utils/binaryCodec"));
exports.WsFrame = __importStar(require("./utils/wsFrame"));
var binaryCodec_1 = require("./utils/binaryCodec");
Object.defineProperty(exports, "BINARY_PLACEHOLDER_PREFIX", { enumerable: true, get: function () { return binaryCodec_1.BINARY_PLACEHOLDER_PREFIX; } });
var wsFrame_1 = require("./utils/wsFrame");
Object.defineProperty(exports, "encodeFrame", { enumerable: true, get: function () { return wsFrame_1.encodeFrame; } });
Object.defineProperty(exports, "decodeFrame", { enumerable: true, get: function () { return wsFrame_1.decodeFrame; } });
Object.defineProperty(exports, "toUint8Array", { enumerable: true, get: function () { return wsFrame_1.toUint8Array; } });
//# sourceMappingURL=protocol.js.map