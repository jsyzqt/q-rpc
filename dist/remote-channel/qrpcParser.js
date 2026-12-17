"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.QrpcParser = void 0;
const stream_1 = require("stream");
const body_parser_1 = __importDefault(require("body-parser"));
const express_async_handler_1 = __importDefault(require("express-async-handler"));
const multer_1 = __importDefault(require("multer"));
const binaryCodec_1 = require("../utils/binaryCodec");
const errors_1 = require("../errors");
const serializationError_1 = require("../utils/serializationError");
const dispatch_1 = require("./dispatch");
const policy_1 = require("../policy");
const DEFAULT_MULTER_LIMITS = {
    fileSize: 50 * 1024 * 1024, // 50 MiB per file
    files: 100,
    fields: 100,
    parts: 200,
};
const createMultipartParser = (options) => { var _a; return (0, multer_1.default)({
    ...options,
    limits: {
        ...DEFAULT_MULTER_LIMITS,
        ...((_a = options === null || options === void 0 ? void 0 : options.limits) !== null && _a !== void 0 ? _a : {}),
    },
}); };
const DEFAULT_BODY_PARSER_LIMIT = '50mb';
const createBodyParserOptions = (options) => {
    if (!options) {
        return { limit: DEFAULT_BODY_PARSER_LIMIT };
    }
    return { limit: DEFAULT_BODY_PARSER_LIMIT, ...options };
};
const isMultipartRequest = (req) => {
    var _a;
    var _b;
    const contentType = String((_b = (_a = req.headers) === null || _a === void 0 ? void 0 : _a['content-type']) !== null && _b !== void 0 ? _b : '');
    return contentType.includes('multipart/form-data');
};
/**
 * Serialize an rpc response. When the response carries binary data it is encoded
 * as `multipart/form-data` (a `rpc-json` part plus one part per binary value);
 * otherwise it is sent as plain JSON.
 */
const respond = async (res, rpcRes) => {
    if (rpcRes.isErr && rpcRes.error && !res.headersSent) {
        // RPC-level errors map to an HTTP status by code (already serialized in
        // the response body, so clients can still read the structured error).
        res.status((0, errors_1.httpStatusForError)(rpcRes.error.code));
        res.setHeader('X-Qrpc-Error', String(rpcRes.error.code));
    }
    const { payload, binaries } = (0, binaryCodec_1.extractBinary)(rpcRes);
    if (binaries.length === 0) {
        res.json(payload);
        return;
    }
    const form = new FormData();
    for (const item of binaries) {
        form.append(item.id, (0, binaryCodec_1.toBlob)(item.data), item.id);
    }
    if (binaries.length > 0) {
        form.append('rpc-meta', JSON.stringify(binaries.map(item => { var _a; return ({
            id: item.id,
            ...((_a = item.meta) !== null && _a !== void 0 ? _a : {}),
        }); })));
    }
    form.append('rpc-json', JSON.stringify(payload));
    const response = new Response(form);
    res.setHeader('Content-Type', response.headers.get('content-type') || 'multipart/form-data');
    if (!response.body) {
        res.end();
        return;
    }
    // Stream the multipart body instead of buffering the whole payload.
    const stream = stream_1.Readable.fromWeb(response.body);
    stream.on('error', () => {
        try {
            res.destroy();
        }
        catch (e) {
            // ignore
        }
    });
    stream.pipe(res);
};
const runMethods = async (qrpcServer, req, res, rpcReq, dispatchOptions) => {
    var _a;
    const headers = (_a = req.headers) !== null && _a !== void 0 ? _a : {};
    const idempotencyKey = headers['x-qrpc-idempotency-key'];
    const taskId = headers['x-qrpc-task-id'];
    const deadlineHeader = headers['x-qrpc-deadline'];
    const metaHeader = headers['x-qrpc-meta'];
    let meta;
    if (metaHeader) {
        try {
            meta = JSON.parse(String(metaHeader));
        }
        catch (e) {
            meta = undefined;
        }
    }
    const policyInput = {
        transport: 'http',
        req,
        res,
        request: rpcReq,
    };
    const response = await (0, dispatch_1.dispatchCall)(qrpcServer, rpcReq, {
        transport: 'http',
        extra: [req, res],
        idempotencyKey: idempotencyKey ? String(idempotencyKey) : undefined,
        taskId: taskId ? String(taskId) : undefined,
        deadline: deadlineHeader ? Number(deadlineHeader) : undefined,
        meta,
        taskRegistry: dispatchOptions === null || dispatchOptions === void 0 ? void 0 : dispatchOptions.taskRegistry,
        metrics: dispatchOptions === null || dispatchOptions === void 0 ? void 0 : dispatchOptions.metrics,
        policy: dispatchOptions === null || dispatchOptions === void 0 ? void 0 : dispatchOptions.policy,
        taskPolicy: dispatchOptions === null || dispatchOptions === void 0 ? void 0 : dispatchOptions.taskPolicy,
        policyMode: dispatchOptions === null || dispatchOptions === void 0 ? void 0 : dispatchOptions.policyMode,
        policyTimeoutMs: dispatchOptions === null || dispatchOptions === void 0 ? void 0 : dispatchOptions.policyTimeoutMs,
        afterCallTimeoutMs: dispatchOptions === null || dispatchOptions === void 0 ? void 0 : dispatchOptions.afterCallTimeoutMs,
        maxAuditQueue: dispatchOptions === null || dispatchOptions === void 0 ? void 0 : dispatchOptions.maxAuditQueue,
        logger: dispatchOptions === null || dispatchOptions === void 0 ? void 0 : dispatchOptions.logger,
        policyInput,
    });
    await respond(res, response);
};
const decodeRequest = (req) => {
    if (isMultipartRequest(req)) {
        const raw = JSON.parse(req.body['rpc-json']);
        const metaList = req.body['rpc-meta'] ? JSON.parse(req.body['rpc-meta']) : [];
        const metaById = new Map();
        for (const meta of metaList) {
            if (meta && meta.id) {
                metaById.set(meta.id, meta);
            }
        }
        const binaries = (req.files || []).map(f => ({
            id: f.fieldname,
            data: f.buffer,
            meta: metaById.get(f.fieldname),
        }));
        return (0, binaryCodec_1.restoreBinary)(raw, binaries);
    }
    // JSON path: still run restoreBinary so encoded Map/Set (and any placeholders)
    // are reconstructed even when no binary files are present.
    return (0, binaryCodec_1.restoreBinary)(req.body, []);
};
class QrpcParser {
    /**
     * Content-type aware middleware. Handles both `application/json` and
     * `multipart/form-data` requests, and returns binary responses as multipart.
     */
    static rpc(qrpcServer, bodyParserOptions, multerOptions, dispatchOptions) {
        (0, policy_1.validatePolicyOptions)(dispatchOptions !== null && dispatchOptions !== void 0 ? dispatchOptions : {}, qrpcServer);
        return [
            createMultipartParser(multerOptions).any(),
            body_parser_1.default.json(createBodyParserOptions(bodyParserOptions)),
            (0, express_async_handler_1.default)(async (req, res, next) => {
                let rpcReq;
                try {
                    rpcReq = decodeRequest(req);
                }
                catch (e) {
                    await respond(res, (0, dispatch_1.rpcErrorResponse)(new errors_1.QrpcError({
                        code: errors_1.QrpcErrorCode.SERIALIZATION_ERROR,
                        message: 'Error occours when checking input request data.',
                        origin: 'protocol',
                        data: (0, serializationError_1.serializationError)(e),
                    })));
                    return;
                }
                await runMethods(qrpcServer, req, res, rpcReq, dispatchOptions);
            }),
        ];
    }
    static rpcJson(qrpcServer, bodyParserOptions, dispatchOptions) {
        (0, policy_1.validatePolicyOptions)(dispatchOptions !== null && dispatchOptions !== void 0 ? dispatchOptions : {}, qrpcServer);
        return [
            body_parser_1.default.json(createBodyParserOptions(bodyParserOptions)),
            (0, express_async_handler_1.default)(async (req, res, next) => {
                let rpcReq;
                try {
                    rpcReq = decodeRequest(req);
                }
                catch (e) {
                    await respond(res, (0, dispatch_1.rpcErrorResponse)(new errors_1.QrpcError({
                        code: errors_1.QrpcErrorCode.SERIALIZATION_ERROR,
                        message: 'Error occours when checking input request data.',
                        origin: 'protocol',
                        data: (0, serializationError_1.serializationError)(e),
                    })));
                    return;
                }
                await runMethods(qrpcServer, req, res, rpcReq, dispatchOptions);
            }),
        ];
    }
    static rpcMultipart(qrpcServer, multerOptions, dispatchOptions) {
        (0, policy_1.validatePolicyOptions)(dispatchOptions !== null && dispatchOptions !== void 0 ? dispatchOptions : {}, qrpcServer);
        return [
            createMultipartParser(multerOptions).any(),
            (0, express_async_handler_1.default)(async (req, res, next) => {
                let rpcReq;
                try {
                    rpcReq = decodeRequest(req);
                }
                catch (e) {
                    await respond(res, (0, dispatch_1.rpcErrorResponse)(new errors_1.QrpcError({
                        code: errors_1.QrpcErrorCode.SERIALIZATION_ERROR,
                        message: 'Error occours when checking input request data.',
                        origin: 'protocol',
                        data: (0, serializationError_1.serializationError)(e),
                    })));
                    return;
                }
                await runMethods(qrpcServer, req, res, rpcReq, dispatchOptions);
            }),
        ];
    }
}
exports.QrpcParser = QrpcParser;
//# sourceMappingURL=qrpcParser.js.map