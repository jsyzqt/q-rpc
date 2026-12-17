import { Readable } from 'stream';
import bodyParser from 'body-parser';
import asyncHandler from 'express-async-handler';
import multer from 'multer';
import { extractBinary, restoreBinary, toBlob, QrpcBinaryItem, QrpcBinaryMeta } from '../utils/binaryCodec';
import { QrpcDispatcher, rpcRequest, rpcResponse } from '../interfaces';
import { httpStatusForError, QrpcError, QrpcErrorCode } from '../errors';
import { serializationError } from '../utils/serializationError';
import { dispatchCall, rpcErrorResponse } from './dispatch';
import type { QrpcTaskRegistry } from '../tasks';
import type { QrpcMetrics } from '../metrics';
import { QrpcHttpPolicyInput, QrpcPolicyOptions, validatePolicyOptions } from '../policy';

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

export interface QrpcParserDispatchOptions extends QrpcPolicyOptions<any, any> {
    taskRegistry?: QrpcTaskRegistry;
    metrics?: QrpcMetrics;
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
    if (rpcRes.isErr && rpcRes.error && !res.headersSent) {
        // RPC-level errors map to an HTTP status by code (already serialized in
        // the response body, so clients can still read the structured error).
        res.status(httpStatusForError(rpcRes.error.code));
        res.setHeader('X-Qrpc-Error', String(rpcRes.error.code));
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
    if (binaries.length > 0) {
        form.append('rpc-meta', JSON.stringify(binaries.map(item => ({
            id: item.id,
            ...(item.meta ?? {}),
        }))));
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

const runMethods = async (
    qrpcServer: QrpcDispatcher,
    req: any,
    res: any,
    rpcReq: rpcRequest,
    dispatchOptions?: QrpcParserDispatchOptions,
): Promise<void> => {
    const headers = req.headers ?? {};
    const idempotencyKey = headers['x-qrpc-idempotency-key'];
    const taskId = headers['x-qrpc-task-id'];
    const deadlineHeader = headers['x-qrpc-deadline'];
    const metaHeader = headers['x-qrpc-meta'];

    let meta: Record<string, any> | undefined;
    if (metaHeader) {
        try {
            meta = JSON.parse(String(metaHeader));
        } catch (e) {
            meta = undefined;
        }
    }

    const policyInput: QrpcHttpPolicyInput = {
        transport: 'http',
        req,
        res,
        request: rpcReq,
    };
    const response = await dispatchCall(qrpcServer, rpcReq, {
        transport: 'http',
        extra: [req, res],
        idempotencyKey: idempotencyKey ? String(idempotencyKey) : undefined,
        taskId: taskId ? String(taskId) : undefined,
        deadline: deadlineHeader ? Number(deadlineHeader) : undefined,
        meta,
        taskRegistry: dispatchOptions?.taskRegistry,
        metrics: dispatchOptions?.metrics,
        policy: dispatchOptions?.policy,
        taskPolicy: dispatchOptions?.taskPolicy,
        policyMode: dispatchOptions?.policyMode,
        policyTimeoutMs: dispatchOptions?.policyTimeoutMs,
        afterCallTimeoutMs: dispatchOptions?.afterCallTimeoutMs,
        maxAuditQueue: dispatchOptions?.maxAuditQueue,
        logger: dispatchOptions?.logger,
        policyInput,
    });
    await respond(res, response);
};

const decodeRequest = (req: any): rpcRequest => {
    if (isMultipartRequest(req)) {
        const raw = JSON.parse(req.body['rpc-json']);
        const metaList: QrpcBinaryMeta[] = req.body['rpc-meta'] ? JSON.parse(req.body['rpc-meta']) : [];
        const metaById = new Map<string, QrpcBinaryMeta>();
        for (const meta of metaList) {
            if (meta && (meta as any).id) {
                metaById.set((meta as any).id, meta);
            }
        }
        const binaries: QrpcBinaryItem[] = ((req.files as any[]) || []).map(f => ({
            id: f.fieldname,
            data: f.buffer,
            meta: metaById.get(f.fieldname),
        }));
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
    static rpc<T = any>(qrpcServer: QrpcDispatcher, bodyParserOptions?: QrpcBodyParserOptions, multerOptions?: QrpcMultipartOptions, dispatchOptions?: QrpcParserDispatchOptions): QrpcRequestHandler[] {
        validatePolicyOptions(dispatchOptions ?? {}, qrpcServer);
        return [
            createMultipartParser(multerOptions).any(),
            bodyParser.json(createBodyParserOptions(bodyParserOptions)),
            asyncHandler(async (req: any, res: any, next: QrpcNextFunction) => {
                let rpcReq: rpcRequest;
                try {
                    rpcReq = decodeRequest(req);
                } catch (e) {
                    await respond(res, rpcErrorResponse(new QrpcError({
                        code: QrpcErrorCode.SERIALIZATION_ERROR,
                        message: 'Error occours when checking input request data.',
                        origin: 'protocol',
                        data: serializationError(e),
                    })));
                    return;
                }
                await runMethods(qrpcServer, req, res, rpcReq, dispatchOptions);
            }),
        ];
    }

    static rpcJson<T = any>(qrpcServer: QrpcDispatcher, bodyParserOptions?: QrpcBodyParserOptions, dispatchOptions?: QrpcParserDispatchOptions): QrpcRequestHandler[] {
        validatePolicyOptions(dispatchOptions ?? {}, qrpcServer);
        return [
            bodyParser.json(createBodyParserOptions(bodyParserOptions)),
            asyncHandler(async (req: any, res: any, next: QrpcNextFunction) => {
                let rpcReq: rpcRequest;
                try {
                    rpcReq = decodeRequest(req);
                } catch (e) {
                    await respond(res, rpcErrorResponse(new QrpcError({
                        code: QrpcErrorCode.SERIALIZATION_ERROR,
                        message: 'Error occours when checking input request data.',
                        origin: 'protocol',
                        data: serializationError(e),
                    })));
                    return;
                }
                await runMethods(qrpcServer, req, res, rpcReq, dispatchOptions);
            }),
        ];
    }

    static rpcMultipart<T = any>(qrpcServer: QrpcDispatcher, multerOptions?: QrpcMultipartOptions, dispatchOptions?: QrpcParserDispatchOptions): QrpcRequestHandler[] {
        validatePolicyOptions(dispatchOptions ?? {}, qrpcServer);
        return [
            createMultipartParser(multerOptions).any(),
            asyncHandler(async (req: any, res: any, next: QrpcNextFunction) => {
                let rpcReq: rpcRequest;
                try {
                    rpcReq = decodeRequest(req);
                } catch (e) {
                    await respond(res, rpcErrorResponse(new QrpcError({
                        code: QrpcErrorCode.SERIALIZATION_ERROR,
                        message: 'Error occours when checking input request data.',
                        origin: 'protocol',
                        data: serializationError(e),
                    })));
                    return;
                }
                await runMethods(qrpcServer, req, res, rpcReq, dispatchOptions);
            }),
        ];
    }
}

