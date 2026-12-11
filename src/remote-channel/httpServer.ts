import bodyParser from 'body-parser';
import type { RequestHandler } from 'express';
import type multer from 'multer';
import { qRPCServer } from '../remote';
import { QrpcServerTransport } from '../interfaces';
import { QrpcParser } from './qrpcParser';

export interface HttpServerTransportOptions {
    bodyParserOptions?: bodyParser.OptionsJson;
    multerOptions?: multer.Options;
}

/**
 * Server transport backed by HTTP. Exposes Express middleware that must be
 * mounted by the caller, e.g. `app.post('/rpc', transport.middleware)`. HTTP is
 * stateless, so it does not support server push.
 */
export class HttpServerTransport<T> implements QrpcServerTransport<T> {
    public readonly type = 'http' as const;
    public readonly supportsServerPush = false;
    public readonly middleware: RequestHandler[];

    constructor(qrpcServer: qRPCServer<T>, options: HttpServerTransportOptions = {}) {
        this.middleware = QrpcParser.rpc(qrpcServer, options.bodyParserOptions, options.multerOptions);
    }

    public close(callback?: (err?: Error) => void): void {
        callback?.();
    }
}
