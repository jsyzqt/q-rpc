"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.QrpcWsServer = void 0;
const ws_1 = require("ws");
const errors_1 = require("../errors");
const wsFrame_1 = require("../utils/wsFrame");
const random_id_1 = require("../utils/random-id");
const dispatch_1 = require("./dispatch");
const wsProtocol_1 = require("../wsProtocol");
class WsConnection {
    constructor(socket, pushTimeout, maxPendingPushes) {
        this.socket = socket;
        this.pushTimeout = pushTimeout;
        this.maxPendingPushes = maxPendingPushes;
        this.id = (0, random_id_1.getUniqueID)();
        this.alive = true;
        this.inflight = new Map();
        this.pending = new Map();
        this.streams = new Map();
        // Serialize sends per connection; awaiting the socket send callback applies
        // backpressure so large payloads / slow clients do not grow memory unbounded.
        this.sendChain = Promise.resolve();
    }
    call(method, args = [], additionID = 'server') {
        if (this.pending.size >= this.maxPendingPushes) {
            return Promise.reject(new errors_1.QrpcError({
                code: errors_1.QrpcErrorCode.OVERLOADED,
                message: `Too many pending push calls (${this.pending.size}).`,
                origin: 'transport',
            }));
        }
        let id = `srv_${(0, random_id_1.getUniqueID)()}`;
        while (this.pending.has(id)) {
            id = `srv_${(0, random_id_1.getUniqueID)()}`;
        }
        const message = {
            v: wsProtocol_1.QRPC_PROTOCOL_VERSION,
            type: 'call',
            id,
            service: additionID,
            method,
            args,
            meta: this.pushTimeout > 0 ? { timeout: this.pushTimeout } : undefined,
        };
        return new Promise((resolve, reject) => {
            const entry = { resolve, reject };
            if (this.pushTimeout > 0) {
                entry.timer = setTimeout(() => {
                    this.pending.delete(id);
                    reject(new errors_1.QrpcError({
                        code: errors_1.QrpcErrorCode.TIMEOUT,
                        message: `Server push timeout after ${this.pushTimeout}ms.`,
                        origin: 'transport',
                    }));
                }, this.pushTimeout);
            }
            this.pending.set(id, entry);
            this.send(message).then(() => { }, (e) => {
                this.pending.delete(id);
                if (entry.timer) {
                    clearTimeout(entry.timer);
                }
                reject(e);
            });
        });
    }
    openStream(meta) {
        const id = `stream_${(0, random_id_1.getUniqueID)()}`;
        let seq = 0;
        const state = { closed: false };
        this.streams.set(id, state);
        void this.send({
            v: wsProtocol_1.QRPC_PROTOCOL_VERSION,
            type: 'stream-open',
            id,
            meta,
        }).catch(() => {
            state.closed = true;
            this.streams.delete(id);
        });
        return {
            id,
            write: async (data) => {
                if (state.closed) {
                    return;
                }
                await this.send({
                    v: wsProtocol_1.QRPC_PROTOCOL_VERSION,
                    type: 'stream-data',
                    id,
                    seq: seq++,
                    data,
                });
            },
            end: async (error) => {
                if (state.closed) {
                    return;
                }
                state.closed = true;
                this.streams.delete(id);
                await this.send({
                    v: wsProtocol_1.QRPC_PROTOCOL_VERSION,
                    type: 'stream-end',
                    id,
                    seq,
                    error,
                });
            },
        };
    }
    handleStreamCancel(id) {
        const state = this.streams.get(id);
        if (state) {
            state.closed = true;
            this.streams.delete(id);
        }
    }
    sendRaw(message) {
        return this.send(message);
    }
    close(code, reason) {
        this.socket.close(code, reason);
    }
    async sendResult(id, response) {
        const message = response.isErr
            ? {
                v: wsProtocol_1.QRPC_PROTOCOL_VERSION,
                type: 'result',
                id,
                error: response.error,
            }
            : {
                v: wsProtocol_1.QRPC_PROTOCOL_VERSION,
                type: 'result',
                id,
                result: response.remoteReturned,
            };
        await this.send(message);
    }
    handleResult(id, message) {
        const entry = this.pending.get(id);
        if (!entry) {
            return;
        }
        this.pending.delete(id);
        if (entry.timer) {
            clearTimeout(entry.timer);
        }
        entry.resolve(message.error
            ? { isErr: true, error: message.error }
            : { isErr: false, remoteReturned: message.result });
    }
    rejectAll(reason) {
        for (const entry of this.pending.values()) {
            if (entry.timer) {
                clearTimeout(entry.timer);
            }
            entry.reject(reason);
        }
        this.pending.clear();
        for (const state of this.streams.values()) {
            state.closed = true;
        }
        this.streams.clear();
    }
    send(message) {
        const run = this.sendChain.then(() => this.writeEncoded(message), () => this.writeEncoded(message));
        this.sendChain = run.then(() => undefined, () => undefined);
        return run;
    }
    async writeEncoded(message) {
        const frame = await (0, wsFrame_1.encodeFrame)(message);
        await this.writeFrame(frame);
    }
    writeFrame(frame) {
        if (this.socket.readyState !== ws_1.WebSocket.OPEN) {
            return Promise.reject(new errors_1.QrpcError({
                code: errors_1.QrpcErrorCode.CONNECTION_CLOSED,
                message: 'WebSocket is not open.',
                origin: 'transport',
            }));
        }
        return new Promise((resolve, reject) => {
            this.socket.send(frame, err => err ? reject(err) : resolve());
        });
    }
}
/**
 * WebSocket endpoint for a {@link qRPCServer}, protocol v2.
 */
class QrpcWsServer {
    constructor(qrpcServer, options = {}) {
        var _a, _b, _c, _d, _e;
        this.qrpcServer = qrpcServer;
        this.type = 'websocket';
        this.supportsServerPush = true;
        this.connections = new Map();
        this.createContext = options.createContext;
        this.verifyClient = options.verifyClient;
        this.allowedOrigins = options.allowedOrigins;
        this.pushTimeout = (_a = options.pushTimeout) !== null && _a !== void 0 ? _a : 30000;
        this.maxPendingPushes = (_b = options.maxPendingPushes) !== null && _b !== void 0 ? _b : 1024;
        this.maxConcurrentCalls = (_c = options.maxConcurrentCalls) !== null && _c !== void 0 ? _c : 32;
        this.heartbeatInterval = (_d = options.heartbeatInterval) !== null && _d !== void 0 ? _d : 0;
        if (options.wss) {
            this.wss = options.wss;
            this.ownsWss = false;
        }
        else {
            this.wss = new ws_1.WebSocketServer({
                server: options.server,
                path: (_e = options.path) !== null && _e !== void 0 ? _e : '/rpc',
                maxPayload: options.maxPayload,
                perMessageDeflate: options.perMessageDeflate,
                verifyClient: (info) => this.verifyHandshake({
                    origin: info.origin,
                    secure: info.secure,
                    req: info.req,
                }),
            });
            this.ownsWss = true;
        }
        this.wss.on('connection', (socket, req) => this.onConnection(socket, req));
    }
    verifyHandshake(info) {
        if (!this.isOriginAllowed(info.origin)) {
            return false;
        }
        if (this.verifyClient && !this.verifyClient(info)) {
            return false;
        }
        return true;
    }
    isOriginAllowed(origin) {
        const allowed = this.allowedOrigins;
        if (!allowed) {
            return true;
        }
        if (typeof allowed === 'function') {
            return allowed(origin);
        }
        if (allowed instanceof RegExp) {
            return typeof origin === 'string' && allowed.test(origin);
        }
        if (allowed.includes('*')) {
            return true;
        }
        return typeof origin === 'string' && allowed.includes(origin);
    }
    get server() {
        return this.wss;
    }
    getConnections() {
        return [...this.connections.values()];
    }
    /** Push a call to a single connected client. */
    call(connectionId, method, args = [], additionID) {
        const connection = this.connections.get(connectionId);
        if (!connection) {
            return Promise.reject(new Error(`Unknown connection '${connectionId}'.`));
        }
        return connection.call(method, args, additionID);
    }
    /** Push a call to every connected client. Rejected pushes become error responses. */
    async broadcast(method, args = [], additionID) {
        const results = await Promise.allSettled([...this.connections.values()].map(connection => connection.call(method, args, additionID)));
        return results.map(result => result.status === 'fulfilled' ? result.value : (0, dispatch_1.rpcErrorResponse)(result.reason));
    }
    close(callback) {
        for (const connection of this.connections.values()) {
            connection.socket.close();
        }
        if (this.ownsWss) {
            this.wss.close(callback);
        }
        else {
            callback === null || callback === void 0 ? void 0 : callback();
        }
    }
    onConnection(socket, req) {
        var _a;
        if (!this.verifyHandshake({
            origin: req.headers.origin,
            secure: !!req.socket.encrypted,
            req,
        })) {
            try {
                socket.close(1008, 'origin not allowed');
            }
            catch (closeError) {
                // ignore
            }
            return;
        }
        const connection = new WsConnection(socket, this.pushTimeout, this.maxPendingPushes);
        try {
            connection.context = (_a = this.createContext) === null || _a === void 0 ? void 0 : _a.call(this, socket, req, connection);
        }
        catch (e) {
            try {
                socket.close(1011, 'context error');
            }
            catch (closeError) {
                // ignore
            }
            return;
        }
        this.connections.set(connection.id, connection);
        socket.on('message', (data) => {
            void this.handleMessage(connection, data).catch(() => {
                // handleMessage already turns failures into responses; nothing to do.
            });
        });
        socket.on('error', () => {
            this.connections.delete(connection.id);
            connection.rejectAll(new errors_1.QrpcError({
                code: errors_1.QrpcErrorCode.CONNECTION_CLOSED,
                message: 'Connection error.',
                origin: 'transport',
            }));
        });
        socket.on('close', () => {
            this.connections.delete(connection.id);
            connection.rejectAll(new errors_1.QrpcError({
                code: errors_1.QrpcErrorCode.CONNECTION_CLOSED,
                message: 'Connection closed.',
                origin: 'transport',
            }));
        });
        if (this.heartbeatInterval > 0) {
            this.startServerHeartbeat(connection, socket);
        }
    }
    startServerHeartbeat(connection, socket) {
        const timer = setInterval(() => {
            if (!connection.alive) {
                try {
                    socket.terminate();
                }
                catch (e) {
                    // ignore
                }
                clearInterval(timer);
                return;
            }
            connection.alive = false;
            void connection.sendRaw({
                v: wsProtocol_1.QRPC_PROTOCOL_VERSION,
                type: 'ping',
                id: (0, random_id_1.getUniqueID)(),
            }).catch(() => undefined);
        }, this.heartbeatInterval);
        if (typeof timer.unref === 'function') {
            timer.unref();
        }
        socket.on('close', () => clearInterval(timer));
    }
    async handleMessage(connection, data) {
        let message;
        try {
            const bytes = await (0, wsFrame_1.toUint8Array)(data);
            message = (0, wsFrame_1.decodeFrame)(bytes);
        }
        catch (e) {
            try {
                connection.socket.close(1002, 'invalid frame');
            }
            catch (closeError) {
                // ignore
            }
            return;
        }
        if (!(0, wsProtocol_1.isQrpcMessageV2)(message)) {
            try {
                connection.socket.close(1002, 'invalid message');
            }
            catch (closeError) {
                // ignore
            }
            return;
        }
        switch (message.type) {
            case 'result':
                connection.handleResult(message.id, message);
                return;
            case 'call':
                await this.handleCall(connection, message);
                return;
            case 'notify':
                this.handleNotify(connection, message);
                return;
            case 'cancel':
                await this.handleCancel(connection, message);
                return;
            case 'ping':
                await connection.sendRaw({
                    v: wsProtocol_1.QRPC_PROTOCOL_VERSION,
                    type: 'pong',
                    id: message.id,
                });
                return;
            case 'pong':
                connection.alive = true;
                return;
            case 'stream-cancel':
                connection.handleStreamCancel(message.id);
                return;
            default:
                return;
        }
    }
    async handleCall(connection, message) {
        var _a, _b;
        if (connection.inflight.size >= this.maxConcurrentCalls) {
            await connection.sendResult(message.id, {
                isErr: true,
                error: {
                    code: errors_1.QrpcErrorCode.OVERLOADED,
                    message: `Too many concurrent calls (${connection.inflight.size}).`,
                    origin: 'remote',
                },
            });
            return;
        }
        const controller = new AbortController();
        connection.inflight.set(message.id, { controller });
        const request = {
            mjRPCClient: '2.0',
            method: message.method,
            args: (_a = message.args) !== null && _a !== void 0 ? _a : [],
            additionID: (_b = message.service) !== null && _b !== void 0 ? _b : 'default',
            id: message.id,
        };
        try {
            const response = await (0, dispatch_1.dispatchRequest)(this.qrpcServer, request, connection.context, connection, { signal: controller.signal, meta: message.meta });
            if (!controller.signal.aborted) {
                await connection.sendResult(message.id, response);
            }
        }
        finally {
            connection.inflight.delete(message.id);
        }
    }
    handleNotify(connection, message) {
        var _a, _b;
        const request = {
            mjRPCClient: '2.0',
            method: message.method,
            args: (_a = message.args) !== null && _a !== void 0 ? _a : [],
            additionID: (_b = message.service) !== null && _b !== void 0 ? _b : 'default',
            id: `notify_${(0, random_id_1.getUniqueID)()}`,
        };
        void (0, dispatch_1.dispatchRequest)(this.qrpcServer, request, connection.context, connection, { meta: message.meta, notify: true }).catch(() => undefined);
    }
    async handleCancel(connection, message) {
        const record = connection.inflight.get(message.id);
        if (!record) {
            await connection.sendRaw({
                v: wsProtocol_1.QRPC_PROTOCOL_VERSION,
                type: 'cancel-ack',
                id: message.id,
                status: 'unknown',
            });
            return;
        }
        record.controller.abort();
        await connection.sendRaw({
            v: wsProtocol_1.QRPC_PROTOCOL_VERSION,
            type: 'cancel-ack',
            id: message.id,
            status: 'cancelled',
        });
    }
}
exports.QrpcWsServer = QrpcWsServer;
//# sourceMappingURL=wsServer.js.map