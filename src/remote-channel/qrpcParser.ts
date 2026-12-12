import { Readable } from 'stream';
import bodyParser from 'body-parser';
import asyncHandler from 'express-async-handler';
import multer from 'multer';
import { extractBinary, restoreBinary, toBlob, QrpcBinaryItem } from '../utils/binaryCodec';
import { qRPCServer } from '../remote';
import { rpcRequest, rpcResponse } from '../interfaces';
import { dispatchRequest, rpcErrorResponse } from './dispatch';

// Structural middleware/option types so emitted declarations do not depend on
// `express`, `@types/body-parser` or `@types/multer`.
export type QrpcNextFunction = (err?: any) => void;
export type QrpcRequestHandler = (req: any, res: any, next: QrpcNextFunction) => any;

export interface QrpcBodyParserOptions {
    limit?: string | number;
    strict?: boolean;
    type?: any;
    reviver?: (key: string, value: any) => any;
    verify?: (req: any, res: any, buf: any, encoding: string) => void;
    [key: string]: any;
}

export interface QrpcUploadLimits {
    fieldNameSize?: number;
    fieldSize?: number;
    fields?: number;
    fileSize?: number;
    files?: number;
    parts?: number;
    headerPairs?: number;
    [key: string]: any;
}

export interface QrpcMultipartOptions {
    dest?: string;
    storage?: any;
    fileFilter?: any;
    limits?: QrpcUploadLimits;
    preservePath?: boolean;
    [key: string]: any;
}

const DEFAULT_MULTER_LIMITS: QrpcUploadLimits = {
    fileSize: 50 * 1024 * 1024, // 50 MiB per file
    files: 100,
    fields: 100,
    parts: 200,
};

const createMultipartParser = (options?: QrpcMultipartOptions) => multer({
    ...options,
    limits: {
        ...DEFAULT_MULTER_LIMITS,
        ...(options?.limits ?? {}),
    },
} as multer.Options);

const DEFAULT_BODY_PARSER_LIMIT = '50mb';

const createBodyParserOptions = (options?: QrpcBodyParserOptions): bodyParser.OptionsJson => {
    if (!options) {
        return { limit: DEFAULT_BODY_PARSER_LIMIT };
    }
    return { limit: DEFAULT_BODY_PARSER_LIMIT, ...(options as bodyParser.OptionsJson) };
};

const isMultipartRequest = (req: any): boolean => {
    const contentType = String(req.headers?.['content-type'] ?? '');
    return contentType.includes('multipart/form-data');
};

/**
 * Serialize an rpc response. When the response carries binary data it is encoded
 * as `multipart/form-data` (a `rpc-json` part plus one part per binary value);
 * otherwise it is sent as plain JSON.
 */
const respond = async (res: any, rpcRes: rpcResponse): Promise<void> => {
    if (rpcRes.isErr && !res.headersSent) {
        // Keep the HTTP 200 convention for RPC-level errors, but expose a header
        // so gateways/monitoring can detect them.
        res.setHeader('X-Qrpc-Error', String(rpcRes.errCode ?? 1));
    }

    const { payload, binaries } = extractBinary(rpcRes);

    if (binaries.length === 0) {
        res.json(payload);
        return;
    }

    const form = new FormData();
    for (const item of binaries) {
        form.append(item.id, toBlob(item.data), item.id);
    }
    form.append('rpc-json', JSON.stringify(payload));

    const response = new Response(form);
    res.setHeader('Content-Type', response.headers.get('content-type') || 'multipart/form-data');

    if (!response.body) {
        res.end();
        return;
    }

    // Stream the multipart body instead of buffering the whole payload.
    const stream = (Readable as any).fromWeb(response.body);
    stream.on('error', () => {
        try {
            res.destroy();
        } catch (e) {
            // ignore
        }
    });
    stream.pipe(res);
};

const runMethods = async <T>(qrpcServer: qRPCServer<T>, req: any, res: any, rpcReq: rpcRequest): Promise<void> => {
    const re = await dispatchRequest(qrpcServer, rpcReq, req, res);
    await respond(res, re);
};

const decodeRequest = (req: any): rpcRequest => {
    if (isMultipartRequest(req)) {
        const raw = JSON.parse(req.body['rpc-json']);
        const binaries: QrpcBinaryItem[] = ((req.files as any[]) || []).map(f => ({ id: f.fieldname, data: f.buffer }));
        return restoreBinary(raw, binaries) as rpcRequest;
    }
    // JSON path: still run restoreBinary so encoded Map/Set (and any placeholders)
    // are reconstructed even when no binary files are present.
    return restoreBinary(req.body, []) as rpcRequest;
};

export class QrpcParser {
    /**
     * Content-type aware middleware. Handles both `application/json` and
     * `multipart/form-data` requests, and returns binary responses as multipart.
     */
    static rpc<T>(qrpcServer: qRPCServer<T>, bodyParserOptions?: QrpcBodyParserOptions, multerOptions?: QrpcMultipartOptions): QrpcRequestHandler[] {
        return [
            createMultipartParser(multerOptions).any(),
            bodyParser.json(createBodyParserOptions(bodyParserOptions)),
            asyncHandler(async (req: any, res: any, next: QrpcNextFunction) => {
                let rpcReq: rpcRequest;
                try {
                    rpcReq = decodeRequest(req);
                } catch (e) {
                    await respond(res, rpcErrorResponse(e, 'Error occours when checking input request data.'));
                    return;
                }
                await runMethods(qrpcServer, req, res, rpcReq);
            }),
        ];
    }

    static rpcJson<T>(qrpcServer: qRPCServer<T>, bodyParserOptions?: QrpcBodyParserOptions): QrpcRequestHandler[] {
        return [
            bodyParser.json(createBodyParserOptions(bodyParserOptions)),
            asyncHandler(async (req: any, res: any, next: QrpcNextFunction) => {
                let rpcReq: rpcRequest;
                try {
                    rpcReq = decodeRequest(req);
                } catch (e) {
                    await respond(res, rpcErrorResponse(e, 'Error occours when checking input request data.'));
                    return;
                }
                await runMethods(qrpcServer, req, res, rpcReq);
            }),
        ];
    }

    static rpcMultipart<T>(qrpcServer: qRPCServer<T>, multerOptions?: QrpcMultipartOptions): QrpcRequestHandler[] {
        return [
            createMultipartParser(multerOptions).any(),
            asyncHandler(async (req: any, res: any, next: QrpcNextFunction) => {
                let rpcReq: rpcRequest;
                try {
                    rpcReq = decodeRequest(req);
                } catch (e) {
                    await respond(res, rpcErrorResponse(e, 'Error occours when checking input request data.'));
                    return;
                }
                await runMethods(qrpcServer, req, res, rpcReq);
            }),
        ];
    }
}

export const KK = () => {

};
