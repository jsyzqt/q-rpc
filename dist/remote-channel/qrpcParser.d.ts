import bodyParser from 'body-parser';
import multer from 'multer';
import type { RequestHandler } from 'express';
import { qRPCServer } from '../remote';
export declare class QrpcParser {
    /**
     * Content-type aware middleware. Handles both `application/json` and
     * `multipart/form-data` requests, and returns binary responses as multipart.
     */
    static rpc<T>(qrpcServer: qRPCServer<T>, bodyParserOptions?: bodyParser.OptionsJson, multerOptions?: multer.Options): RequestHandler[];
    static rpcJson<T>(qrpcServer: qRPCServer<T>, bodyParserOptions?: bodyParser.OptionsJson): RequestHandler[];
    static rpcMultipart<T>(qrpcServer: qRPCServer<T>, multerOptions?: multer.Options): RequestHandler[];
}
export declare const KK: () => void;
//# sourceMappingURL=qrpcParser.d.ts.map