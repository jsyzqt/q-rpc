// Node.js server entry point.
export { qRPCServer, qRPCServer as Server, getRpcContext } from './remote';
export type { QRPCServerOptions } from './remote';

export { QrpcError, QrpcErrorCode, httpStatusForError } from './errors';
export type { QrpcErrorInfo, QrpcErrorOptions, QrpcErrorOrigin } from './errors';

export { QrpcServiceRegistry } from './registry';

export { dispatchRequest, rpcErrorResponse } from './remote-channel/dispatch';

export { QrpcParser } from './remote-channel/qrpcParser';
export type {
    QrpcBodyParserOptions,
    QrpcMultipartOptions,
    QrpcNextFunction,
    QrpcRequestHandler,
    QrpcUploadLimits,
} from './remote-channel/qrpcParser';

export { HttpServerTransport } from './remote-channel/httpServer';
export type { HttpServerTransportOptions } from './remote-channel/httpServer';

export { QrpcWsServer } from './remote-channel/wsServer';
export type { QrpcConnection, QrpcWsServerOptions, QrpcWsVerifyInfo } from './remote-channel/wsServer';

export type {
    QrpcDispatcher,
    QrpcServerTransport,
    QrpcTransportType,
    QrpcMessage,
    QrpcCallMessage,
    QrpcResultMessage,
    rpcRequest,
    rpcResponse,
} from './interfaces';

export { createServerTransport } from './transport-server';
export type {
    HttpTransportServerOptions,
    ServerTransportOptions,
    WebSocketTransportServerOptions,
} from './transport-server';
