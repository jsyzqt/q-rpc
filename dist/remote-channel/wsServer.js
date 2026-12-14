"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.QrpcWsServer = void 0;
const ws_1 = require("ws");
const errors_1 = require("../errors");
const wsFrame_1 = require("../utils/wsFrame");
const random_id_1 = require("../utils/random-id");
const dispatch_1 = require("./dispatch");
class WsConnection {
    constructor(socket, pushTimeout) {
        this.socket = socket;
        this.pushTimeout = pushTimeout;
        this.id = (0, random_id_1.getUniqueID)();
        this.pending = new Map();
        // Serialize sends per connection; awaiting the socket send callback applies
        // backpressure so large payloads / slow clients do not grow memory unbounded.
        this.sendChain = Promise.resolve();
    }
    call(method, args = [], additionID = 'server') {
        let id = `srv_${(0, random_id_1.getUniqueID)()}`;
        while (this.pending.has(id)) {
            id = `srv_${(0, random_id_1.getUniqueID)()}`;
        }
        const request = {
            mjRPCClient: '0.1b',
            method,
            args,
            additionID,
            id,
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
            this.send({ kind: 'call', id, request }).then(() => { }, (e) => {
                this.pending.delete(id);
                if (entry.timer) {
                    clearTimeout(entry.timer);
                }
                reject(e);
            });
        });
    }
    close(code, reason) {
        this.socket.close(code, reason);
    }
    async sendResult(id, response) {
        await this.send({ kind: 'result', id, response });
    }
    handleResult(id, response) {
        const entry = this.pending.get(id);
        if (!entry) {
            return;
        }
        this.pending.delete(id);
        if (entry.timer) {
            clearTimeout(entry.timer);
        }
        entry.resolve(response);
    }
    rejectAll(reason) {
        for (const entry of this.pending.values()) {
            if (entry.timer) {
                clearTimeout(entry.timer);
            }
            entry.reject(reason);
        }
        this.pending.clear();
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
 * WebSocket endpoint for a {@link qRPCServer}. Reuses method dispatch and the
 * scheme B frame codec, so JSON and binary payloads work in both directions, and
 * the server can push calls to connected clients.
 */
class QrpcWsServer {
    constructor(qrpcServer, options = {}) {
        var _a, _b;
        this.qrpcServer = qrpcServer;
        this.type = 'websocket';
        this.supportsServerPush = true;
        this.connections = new Map();
        this.createContext = options.createContext;
        this.verifyClient = options.verifyClient;
        this.allowedOrigins = options.allowedOrigins;
        this.pushTimeout = (_a = options.pushTimeout) !== null && _a !== void 0 ? _a : 0;
        if (options.wss) {
            this.wss = options.wss;
            this.ownsWss = false;
        }
        else {
            this.wss = new ws_1.WebSocketServer({
                server: options.server,
                path: (_b = options.path) !== null && _b !== void 0 ? _b : '/rpc',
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
        // Fallback check for reused WebSocketServers where `verifyClient` could
        // not be injected during construction.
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
        const connection = new WsConnection(socket, this.pushTimeout);
        try {
            connection.context = (_a = this.createContext) === null || _a === void 0 ? void 0 : _a.call(this, socket, req, connection);
        }
        catch (e) {
            // Context creation (e.g. auth) failed: refuse the connection instead
            // of leaving an unhandled exception.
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
            connection.rejectAll(new Error('Connection error.'));
        });
        socket.on('close', () => {
            this.connections.delete(connection.id);
            connection.rejectAll(new Error('Connection closed.'));
        });
    }
    async handleMessage(connection, data) {
        let message;
        try {
            const bytes = await (0, wsFrame_1.toUint8Array)(data);
            message = (0, wsFrame_1.decodeFrame)(bytes);
        }
        catch (e) {
            // Malformed frame: close the connection so the client fails fast
            // (its pending calls are rejected) instead of waiting forever.
            try {
                connection.socket.close(1002, 'invalid frame');
            }
            catch (closeError) {
                // ignore
            }
            return;
        }
        if (!message || typeof message !== 'object') {
            return;
        }
        if (message.kind === 'result') {
            connection.handleResult(message.id, message.response);
            return;
        }
        if (message.kind === 'call') {
            const response = await (0, dispatch_1.dispatchRequest)(this.qrpcServer, message.request, connection.context, connection);
            try {
                await connection.sendResult(message.id, response);
            }
            catch (e) {
                // The socket is probably gone; drop the response.
            }
        }
    }
}
exports.QrpcWsServer = QrpcWsServer;
//# sourceMappingURL=wsServer.js.map