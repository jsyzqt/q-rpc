"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isQrpcMessageV2 = exports.QRPC_CANCEL_CANCELLING_CAPABILITY = exports.QRPC_PROTOCOL_VERSION = void 0;
/** Version of the WebSocket RPC protocol carried in each message. */
exports.QRPC_PROTOCOL_VERSION = 2;
/** Capability advertised by clients that understand the `cancelling` state. */
exports.QRPC_CANCEL_CANCELLING_CAPABILITY = 'cancel-cancelling';
const isQrpcMessageV2 = (value) => {
    return !!value
        && typeof value === 'object'
        && value.v === exports.QRPC_PROTOCOL_VERSION
        && typeof value.type === 'string';
};
exports.isQrpcMessageV2 = isQrpcMessageV2;
//# sourceMappingURL=wsProtocol.js.map