import { qRPCServer } from '../remote';
import { QrpcServerTransport } from '../interfaces';
import { QrpcParser, QrpcBodyParserOptions, QrpcMultipartOptions, QrpcRequestHandler } from './qrpcParser';

export interface HttpServerTransportOptions {
    bodyParserOptions?: QrpcBodyParserOptions;
    multerOptions?: QrpcMultipartOptions;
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

    constructor(qrpcServer: qRPCServer<T>, options: HttpServerTransportOptions = {}) {
        this.middleware = QrpcParser.rpc(qrpcServer, options.bodyParserOptions, options.multerOptions);
    }

    public close(callback?: (err?: Error) => void): void {
        callback?.();
    }
}
