import { QrpcDispatcher, QrpcServerTransport } from '../interfaces';
import { QrpcBodyParserOptions, QrpcMultipartOptions, QrpcParserDispatchOptions, QrpcRequestHandler } from './qrpcParser';
export interface HttpServerTransportOptions {
    bodyParserOptions?: QrpcBodyParserOptions;
    multerOptions?: QrpcMultipartOptions;
    dispatchOptions?: QrpcParserDispatchOptions;
}
/**
 * Server transport backed by HTTP. Exposes Express middleware that must be
 * mounted by the caller, e.g. `app.post('/rpc', transport.middleware)`. HTTP is
 * stateless, so it does not support server push.
 */
export declare class HttpServerTransport<T> implements QrpcServerTransport<T> {
    readonly type: 'http';
    readonly supportsServerPush = false;
    readonly middleware: QrpcRequestHandler[];
    constructor(qrpcServer: QrpcDispatcher, options?: HttpServerTransportOptions);
    close(callback?: (err?: Error) => void): void;
}
//# sourceMappingURL=httpServer.d.ts.map