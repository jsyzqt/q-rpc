"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.QrpcWsServer = void 0;
const ws_1 = require("ws");
const errors_1 = require("../errors");
const wsFrame_1 = require("../utils/wsFrame");
const random_id_1 = require("../utils/random-id");
const dispatch_1 = require("./dispatch");
const metrics_1 = require("../metrics");
const policy_1 = require("../policy");
const wsProtocol_1 = require("../wsProtocol");
const cancelStatusForResponse = (response) => {
    var _a;
    if (!response.isErr) {
        return 'completed';
    }
    if (((_a = response.error) === null || _a === void 0 ? void 0 : _a.code) === errors_1.QrpcErrorCode.TASK_STATE_UNKNOWN) {
        return 'unknown';
    }
    return 'cancelled';
};
class WsConnection {
    constructor(socket, req, pushTimeout, maxPendingPushes) {
        this.socket = socket;
        this.req = req;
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
    notify(method, args = [], additionID = 'server') {
        return this.send({
            v: wsProtocol_1.QRPC_PROTOCOL_VERSION,
            type: 'notify',
            service: additionID,
            method,
            args,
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
    get pendingCount() {
        return this.pending.size;
    }
    get streamCount() {
        return this.streams.size;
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
        // End request-level waits on disconnect, but do not confuse this with
        // an explicit task cancellation request handled by the task registry.
        for (const inflight of this.inflight.values()) {
            if (!inflight.controller.signal.aborted) {
                inflight.controller.abort();
            }
        }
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
        (0, policy_1.validatePolicyOptions)(options, qrpcServer);
        this.createContext = options.createContext;
        this.verifyClient = options.verifyClient;
        this.allowedOrigins = options.allowedOrigins;
        this.pushTimeout = (_a = options.pushTimeout) !== null && _a !== void 0 ? _a : 30000;
        this.maxPendingPushes = (_b = options.maxPendingPushes) !== null && _b !== void 0 ? _b : 1024;
        this.maxConcurrentCalls = (_c = options.maxConcurrentCalls) !== null && _c !== void 0 ? _c : 32;
        this.heartbeatInterval = (_d = options.heartbeatInterval) !== null && _d !== void 0 ? _d : 0;
        this.taskRegistry = options.taskRegistry;
        this.metrics = options.metrics;
        this.policy = options.policy;
        this.taskPolicy = options.taskPolicy;
        this.policyMode = options.policyMode;
        this.policyTimeoutMs = options.policyTimeoutMs;
        this.afterCallTimeoutMs = options.afterCallTimeoutMs;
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
    /** Send a one-way notification to a single connected client. */
    notify(connectionId, method, args = [], additionID) {
        const connection = this.connections.get(connectionId);
        if (!connection) {
            return Promise.reject(new Error(`Unknown connection '${connectionId}'.`));
        }
        return connection.notify(method, args, additionID);
    }
    /** Send a one-way notification to every connected client. */
    async broadcastNotify(method, args = [], additionID) {
        await Promise.allSettled([...this.connections.values()].map(connection => connection.notify(method, args, additionID)));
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
    getStats() {
        let inflight = 0;
        let pendingPushes = 0;
        let streams = 0;
        for (const connection of this.connections.values()) {
            inflight += connection.inflight.size;
            pendingPushes += connection.pendingCount;
            streams += connection.streamCount;
        }
        return {
            connections: this.connections.size,
            inflight,
            pendingPushes,
            streams,
        };
    }
    emitConnectionGauge() {
        var _a, _b;
        (_b = (_a = this.metrics) === null || _a === void 0 ? void 0 : _a.onMetric) === null || _b === void 0 ? void 0 : _b.call(_a, {
            name: metrics_1.QrpcMetricName.CONNECTIONS,
            type: 'gauge',
            value: this.connections.size,
            labels: { transport: 'websocket' },
            timestamp: Date.now(),
        });
    }
    onConnection(socket, req) {
        var _a, _b, _c;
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
        const connection = new WsConnection(socket, req, this.pushTimeout, this.maxPendingPushes);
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
        (_c = (_b = this.metrics) === null || _b === void 0 ? void 0 : _b.onMetric) === null || _c === void 0 ? void 0 : _c.call(_b, {
            name: metrics_1.QrpcMetricName.CONNECTIONS_TOTAL,
            type: 'counter',
            value: 1,
            labels: { transport: 'websocket' },
            timestamp: Date.now(),
        });
        this.emitConnectionGauge();
        socket.on('message', (data) => {
            void this.handleMessage(connection, data).catch(() => {
                // handleMessage already turns failures into responses; nothing to do.
            });
        });
        socket.on('error', () => {
            this.connections.delete(connection.id);
            this.emitConnectionGauge();
            connection.rejectAll(new errors_1.QrpcError({
                code: errors_1.QrpcErrorCode.CONNECTION_CLOSED,
                message: 'Connection error.',
                origin: 'transport',
            }));
        });
        socket.on('close', () => {
            this.connections.delete(connection.id);
            this.emitConnectionGauge();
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
        var _a, _b, _c;
        var _d, _e;
        if (connection.inflight.has(message.id)) {
            await connection.sendResult(message.id, {
                isErr: true,
                error: {
                    code: errors_1.QrpcErrorCode.DUPLICATE_REQUEST_ID,
                    message: `Duplicate request id '${message.id}'.`,
                    origin: 'remote',
                },
            });
            return;
        }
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
        const supportsCancelling = Array.isArray(message.capabilities)
            && message.capabilities.includes(wsProtocol_1.QRPC_CANCEL_CANCELLING_CAPABILITY);
        const entry = {
            controller,
            supportsCancelling,
            cancelRequested: false,
        };
        connection.inflight.set(message.id, entry);
        const request = {
            mjRPCClient: '2.0',
            method: message.method,
            args: (_d = message.args) !== null && _d !== void 0 ? _d : [],
            additionID: (_e = message.service) !== null && _e !== void 0 ? _e : 'default',
            id: message.id,
        };
        const policyInput = {
            transport: 'websocket',
            socket: connection.socket,
            req: connection.req,
            connection,
            connectionContext: connection.context,
            request,
            kind: 'call',
        };
        try {
            const response = await (0, dispatch_1.dispatchCall)(this.qrpcServer, request, {
                transport: 'websocket',
                extra: [connection.context, connection, { signal: controller.signal, meta: message.meta }],
                signal: controller.signal,
                taskId: (_a = message.meta) === null || _a === void 0 ? void 0 : _a.taskId,
                idempotencyKey: (_b = message.meta) === null || _b === void 0 ? void 0 : _b.idempotencyKey,
                deadline: (_c = message.meta) === null || _c === void 0 ? void 0 : _c.deadline,
                meta: message.meta,
                taskRegistry: this.taskRegistry,
                metrics: this.metrics,
                policy: this.policy,
                taskPolicy: this.taskPolicy,
                policyMode: this.policyMode,
                policyTimeoutMs: this.policyTimeoutMs,
                afterCallTimeoutMs: this.afterCallTimeoutMs,
                kind: 'call',
                policyInput,
            });
            if (entry.cancelRequested) {
                const finalStatus = cancelStatusForResponse(response);
                entry.finalCancelStatus = finalStatus;
                entry.finalResult = response.isErr ? undefined : response.remoteReturned;
                entry.finalError = response.error;
                if (entry.supportsCancelling) {
                    try {
                        await connection.sendRaw({
                            v: wsProtocol_1.QRPC_PROTOCOL_VERSION,
                            type: 'cancel-ack',
                            id: message.id,
                            status: finalStatus,
                            result: entry.finalResult,
                            error: entry.finalError,
                        });
                    }
                    catch (e) {
                        // Socket may already be gone.
                    }
                }
            }
            try {
                await connection.sendResult(message.id, response);
            }
            catch (e) {
                // Socket may already be gone.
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
        const policyInput = {
            transport: 'websocket',
            socket: connection.socket,
            req: connection.req,
            connection,
            connectionContext: connection.context,
            request,
            kind: 'notify',
        };
        void (0, dispatch_1.dispatchCall)(this.qrpcServer, request, {
            transport: 'websocket',
            extra: [connection.context, connection, { meta: message.meta, notify: true }],
            meta: message.meta,
            metrics: this.metrics,
            policy: this.policy,
            taskPolicy: this.taskPolicy,
            policyMode: this.policyMode,
            policyTimeoutMs: this.policyTimeoutMs,
            afterCallTimeoutMs: this.afterCallTimeoutMs,
            kind: 'notify',
            policyInput,
        }).catch(() => undefined);
    }
    async handleCancel(connection, message) {
        var _a;
        const entry = connection.inflight.get(message.id);
        if (!entry) {
            await connection.sendRaw({
                v: wsProtocol_1.QRPC_PROTOCOL_VERSION,
                type: 'cancel-ack',
                id: message.id,
                status: 'unknown',
            });
            return;
        }
        if (entry.cancelRequested) {
            const status = (_a = entry.finalCancelStatus) !== null && _a !== void 0 ? _a : (entry.supportsCancelling ? 'cancelling' : 'running');
            await connection.sendRaw({
                v: wsProtocol_1.QRPC_PROTOCOL_VERSION,
                type: 'cancel-ack',
                id: message.id,
                status,
                result: entry.finalCancelStatus === 'completed' ? entry.finalResult : undefined,
                error: entry.finalError,
            });
            return;
        }
        entry.cancelRequested = true;
        if (!entry.controller.signal.aborted) {
            entry.controller.abort();
        }
        await connection.sendRaw({
            v: wsProtocol_1.QRPC_PROTOCOL_VERSION,
            type: 'cancel-ack',
            id: message.id,
            status: entry.supportsCancelling ? 'cancelling' : 'running',
        });
    }
}
exports.QrpcWsServer = QrpcWsServer;
//# sourceMappingURL=wsServer.js.map