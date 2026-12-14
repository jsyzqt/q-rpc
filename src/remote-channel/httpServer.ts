import { QrpcDispatcher, QrpcServerTransport } from '../interfaces';
import { QrpcParser, QrpcBodyParserOptions, QrpcMultipartOptions, QrpcParserDispatchOptions, QrpcRequestHandler } from './qrpcParser';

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
export class HttpServerTransport<T> implements QrpcServerTransport<T> {
    public readonly type = 'http' as const;
    public readonly supportsServerPush = false;
    public readonly middleware: QrpcRequestHandler[];

    constructor(qrpcServer: QrpcDispatcher, options: HttpServerTransportOptions = {}) {
        this.middleware = QrpcParser.rpc(qrpcServer, options.bodyParserOptions, options.multerOptions, options.dispatchOptions);
    }

    public close(callback?: (err?: Error) => void): void {
        callback?.();
    }
}
