"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.QrpcWsServer = void 0;
const ws_1 = require("ws");
const errors_1 = require("../errors");
const wsFrame_1 = require("../utils/wsFrame");
const random_id_1 = require("../utils/random-id");
const dispatch_1 = require("./dispatch");
const tasks_1 = require("../tasks");
const metrics_1 = require("../metrics");
const redaction_1 = require("../utils/redaction");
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
    constructor(socket, req, pushTimeout, maxPendingPushes, streamLimits) {
        this.socket = socket;
        this.req = req;
        this.pushTimeout = pushTimeout;
        this.maxPendingPushes = maxPendingPushes;
        this.streamLimits = streamLimits;
        this.id = (0, random_id_1.getUniqueID)();
        this.alive = true;
        this.inflight = new Map();
        this.pendingCallIds = new Set();
        this.notifyInFlight = 0;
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
    releaseStream(state) {
        var _a;
        if (state.released) {
            return;
        }
        state.released = true;
        if (state.idleTimer !== undefined) {
            clearTimeout(state.idleTimer);
            state.idleTimer = undefined;
        }
        (_a = this.streamLimits) === null || _a === void 0 ? void 0 : _a.release();
    }
    closeStreamState(id, state) {
        if (state.closed) {
            return;
        }
        state.closed = true;
        this.streams.delete(id);
        this.releaseStream(state);
    }
    resetStreamIdleTimer(id, state, seqRef) {
        if (!this.streamLimits || this.streamLimits.idleTimeoutMs <= 0) {
            return;
        }
        if (state.idleTimer !== undefined) {
            clearTimeout(state.idleTimer);
        }
        state.idleTimer = setTimeout(() => {
            if (state.closed) {
                return;
            }
            const error = {
                code: errors_1.QrpcErrorCode.TIMEOUT,
                message: 'Stream idle timeout.',
                origin: 'transport',
            };
            this.closeStreamState(id, state);
            void this.send({
                v: wsProtocol_1.QRPC_PROTOCOL_VERSION,
                type: 'stream-end',
                id,
                seq: seqRef.value,
                error,
            }).catch(() => undefined);
        }, this.streamLimits.idleTimeoutMs);
        if (typeof state.idleTimer.unref === 'function') {
            state.idleTimer.unref();
        }
    }
    openStream(meta) {
        var _a, _b;
        const limits = this.streamLimits;
        if (limits) {
            if (limits.maxStreams > 0 && this.streams.size >= limits.maxStreams) {
                (_a = limits.onReject) === null || _a === void 0 ? void 0 : _a.call(limits, 'max_streams_connection');
                throw new errors_1.QrpcError({
                    code: errors_1.QrpcErrorCode.OVERLOADED,
                    message: 'Too many active streams on this connection.',
                    origin: 'transport',
                });
            }
            if (!limits.acquire()) {
                (_b = limits.onReject) === null || _b === void 0 ? void 0 : _b.call(limits, 'max_streams_process');
                throw new errors_1.QrpcError({
                    code: errors_1.QrpcErrorCode.OVERLOADED,
                    message: 'Too many active streams.',
                    origin: 'transport',
                });
            }
        }
        const id = `stream_${(0, random_id_1.getUniqueID)()}`;
        let seq = 0;
        const seqRef = { value: 0 };
        const state = { closed: false, released: false, bufferedBytes: 0 };
        this.streams.set(id, state);
        this.resetStreamIdleTimer(id, state, seqRef);
        void this.send({
            v: wsProtocol_1.QRPC_PROTOCOL_VERSION,
            type: 'stream-open',
            id,
            meta,
        }).catch(() => {
            this.closeStreamState(id, state);
        });
        return {
            id,
            write: async (data) => {
                var _a;
                var _b;
                if (state.closed) {
                    return;
                }
                const bytes = (0, tasks_1.estimateTaskResultBytes)(data);
                const maxBuffered = (_b = limits === null || limits === void 0 ? void 0 : limits.maxBufferedBytes) !== null && _b !== void 0 ? _b : 0;
                if (maxBuffered > 0 && state.bufferedBytes + bytes > maxBuffered) {
                    const error = {
                        code: errors_1.QrpcErrorCode.OVERLOADED,
                        message: 'Stream buffer limit exceeded.',
                        origin: 'transport',
                    };
                    this.closeStreamState(id, state);
                    (_a = limits === null || limits === void 0 ? void 0 : limits.onReject) === null || _a === void 0 ? void 0 : _a.call(limits, 'max_stream_buffer');
                    await this.send({
                        v: wsProtocol_1.QRPC_PROTOCOL_VERSION,
                        type: 'stream-end',
                        id,
                        seq: seqRef.value,
                        error,
                    }).catch(() => undefined);
                    throw new errors_1.QrpcError({
                        code: errors_1.QrpcErrorCode.OVERLOADED,
                        message: 'Stream buffer limit exceeded.',
                        origin: 'transport',
                    });
                }
                state.bufferedBytes += bytes;
                this.resetStreamIdleTimer(id, state, seqRef);
                const currentSeq = seq++;
                seqRef.value = seq;
                try {
                    await this.send({
                        v: wsProtocol_1.QRPC_PROTOCOL_VERSION,
                        type: 'stream-data',
                        id,
                        seq: currentSeq,
                        data,
                    });
                }
                finally {
                    state.bufferedBytes = Math.max(0, state.bufferedBytes - bytes);
                    if (!state.closed) {
                        this.resetStreamIdleTimer(id, state, seqRef);
                    }
                }
            },
            end: async (error) => {
                if (state.closed) {
                    return;
                }
                this.closeStreamState(id, state);
                await this.send({
                    v: wsProtocol_1.QRPC_PROTOCOL_VERSION,
                    type: 'stream-end',
                    id,
                    seq: seqRef.value,
                    error,
                });
            },
        };
    }
    handleStreamCancel(id) {
        const state = this.streams.get(id);
        if (state) {
            this.closeStreamState(id, state);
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
        for (const [id, state] of this.streams) {
            this.closeStreamState(id, state);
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
        var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m, _o, _p;
        this.qrpcServer = qrpcServer;
        this.type = 'websocket';
        this.supportsServerPush = true;
        this.connections = new Map();
        this.callQueue = [];
        this.queuedCallBytes = 0;
        this.queuedByConnection = new Map();
        this.activeOperations = 0;
        this.activeStreams = 0;
        (0, policy_1.validatePolicyOptions)(options, qrpcServer);
        this.createContext = options.createContext;
        this.verifyClient = options.verifyClient;
        this.allowedOrigins = options.allowedOrigins;
        this.pushTimeout = (_a = options.pushTimeout) !== null && _a !== void 0 ? _a : 30000;
        this.maxPendingPushes = (_b = options.maxPendingPushes) !== null && _b !== void 0 ? _b : 1024;
        this.maxConcurrentCalls = (_c = options.maxConcurrentCalls) !== null && _c !== void 0 ? _c : 32;
        this.maxProcessConcurrentCalls = (_d = options.maxProcessConcurrentCalls) !== null && _d !== void 0 ? _d : 1024;
        this.maxQueuedCalls = (_e = options.maxQueuedCalls) !== null && _e !== void 0 ? _e : 64;
        this.maxQueuedBytes = (_f = options.maxQueuedBytes) !== null && _f !== void 0 ? _f : 4 * 1024 * 1024;
        this.maxProcessQueuedCalls = (_g = options.maxProcessQueuedCalls) !== null && _g !== void 0 ? _g : 512;
        this.maxProcessQueuedBytes = (_h = options.maxProcessQueuedBytes) !== null && _h !== void 0 ? _h : 16 * 1024 * 1024;
        this.maxStreamsPerConnection = (_j = options.maxStreamsPerConnection) !== null && _j !== void 0 ? _j : 16;
        this.maxProcessStreams = (_k = options.maxProcessStreams) !== null && _k !== void 0 ? _k : 256;
        this.maxStreamBufferedBytes = (_l = options.maxStreamBufferedBytes) !== null && _l !== void 0 ? _l : 1024 * 1024;
        this.streamIdleTimeoutMs = (_m = options.streamIdleTimeoutMs) !== null && _m !== void 0 ? _m : 30000;
        for (const [name, value] of [
            ['maxConcurrentCalls', this.maxConcurrentCalls],
            ['maxProcessConcurrentCalls', this.maxProcessConcurrentCalls],
            ['maxQueuedCalls', this.maxQueuedCalls],
            ['maxQueuedBytes', this.maxQueuedBytes],
            ['maxProcessQueuedCalls', this.maxProcessQueuedCalls],
            ['maxProcessQueuedBytes', this.maxProcessQueuedBytes],
            ['maxStreamsPerConnection', this.maxStreamsPerConnection],
            ['maxProcessStreams', this.maxProcessStreams],
            ['maxStreamBufferedBytes', this.maxStreamBufferedBytes],
            ['streamIdleTimeoutMs', this.streamIdleTimeoutMs],
        ]) {
            if (!Number.isFinite(value) || value < 0) {
                throw new Error(`${name} must be a non-negative finite number.`);
            }
        }
        this.heartbeatInterval = (_o = options.heartbeatInterval) !== null && _o !== void 0 ? _o : 0;
        this.taskRegistry = options.taskRegistry;
        this.metrics = options.metrics;
        this.policy = options.policy;
        this.taskPolicy = options.taskPolicy;
        this.policyMode = options.policyMode;
        this.policyTimeoutMs = options.policyTimeoutMs;
        this.afterCallTimeoutMs = options.afterCallTimeoutMs;
        this.maxAuditQueue = options.maxAuditQueue;
        this.logger = options.logger;
        if (options.wss) {
            this.wss = options.wss;
            this.ownsWss = false;
        }
        else {
            this.wss = new ws_1.WebSocketServer({
                server: options.server,
                path: (_p = options.path) !== null && _p !== void 0 ? _p : '/rpc',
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
        (0, metrics_1.emitQrpcMetric)(this.metrics, {
            name: metrics_1.QrpcMetricName.CONNECTIONS,
            type: 'gauge',
            value: this.connections.size,
            labels: { transport: 'websocket' },
            timestamp: Date.now(),
        });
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
        const connection = new WsConnection(socket, req, this.pushTimeout, this.maxPendingPushes, {
            maxStreams: this.maxStreamsPerConnection,
            maxBufferedBytes: this.maxStreamBufferedBytes,
            idleTimeoutMs: this.streamIdleTimeoutMs,
            acquire: () => {
                if (this.maxProcessStreams > 0 && this.activeStreams >= this.maxProcessStreams) {
                    return false;
                }
                this.activeStreams++;
                return true;
            },
            release: () => {
                this.activeStreams = Math.max(0, this.activeStreams - 1);
            },
            onReject: reason => {
                (0, metrics_1.emitQrpcMetric)(this.metrics, {
                    name: metrics_1.QrpcMetricName.STREAM_REJECTED_TOTAL,
                    type: 'counter',
                    value: 1,
                    labels: { transport: 'websocket', reason },
                    timestamp: Date.now(),
                });
                (0, redaction_1.emitQrpcLog)(this.logger, 'warn', 'Stream request rejected.', {
                    transport: 'websocket',
                    reason,
                });
            },
        });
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
        (0, metrics_1.emitQrpcMetric)(this.metrics, {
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
            this.removeQueuedForConnection(connection);
            this.emitConnectionGauge();
            connection.rejectAll(new errors_1.QrpcError({
                code: errors_1.QrpcErrorCode.CONNECTION_CLOSED,
                message: 'Connection error.',
                origin: 'transport',
            }));
        });
        socket.on('close', () => {
            this.connections.delete(connection.id);
            this.removeQueuedForConnection(connection);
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
        let frameBytes = 0;
        try {
            const bytes = await (0, wsFrame_1.toUint8Array)(data);
            frameBytes = bytes.byteLength;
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
                await this.handleCall(connection, message, frameBytes);
                return;
            case 'notify':
                this.handleNotify(connection, message, frameBytes);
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
    canStartOperation(connection) {
        if (this.maxConcurrentCalls > 0
            && connection.inflight.size + connection.notifyInFlight >= this.maxConcurrentCalls) {
            return false;
        }
        if (this.maxProcessConcurrentCalls > 0
            && this.activeOperations >= this.maxProcessConcurrentCalls) {
            return false;
        }
        return true;
    }
    emitOverloaded(connection, message, kind, reason) {
        const metricName = kind === 'notify'
            ? metrics_1.QrpcMetricName.NOTIFY_REJECTED_TOTAL
            : metrics_1.QrpcMetricName.OVERLOADED_REJECTED_TOTAL;
        (0, metrics_1.emitQrpcMetric)(this.metrics, {
            name: metricName,
            type: 'counter',
            value: 1,
            labels: { transport: 'websocket', kind, reason },
            timestamp: Date.now(),
        });
        (0, redaction_1.emitQrpcLog)(this.logger, 'warn', 'Inbound request rejected due to resource limits.', {
            transport: 'websocket',
            connectionId: connection.id,
            requestId: message.id,
            method: message.method,
            kind,
            reason,
        });
    }
    removeQueuedCall(connection, id) {
        const index = this.callQueue.findIndex(item => item.connection === connection && item.message.id === id);
        if (index < 0) {
            return false;
        }
        const [removed] = this.callQueue.splice(index, 1);
        this.queuedCallBytes = Math.max(0, this.queuedCallBytes - removed.bytes);
        const counters = this.queuedByConnection.get(connection);
        if (counters) {
            counters.count = Math.max(0, counters.count - 1);
            counters.bytes = Math.max(0, counters.bytes - removed.bytes);
            if (counters.count === 0) {
                this.queuedByConnection.delete(connection);
            }
        }
        connection.pendingCallIds.delete(id);
        return true;
    }
    removeQueuedForConnection(connection) {
        for (let i = this.callQueue.length - 1; i >= 0; i--) {
            if (this.callQueue[i].connection === connection) {
                const [removed] = this.callQueue.splice(i, 1);
                this.queuedCallBytes = Math.max(0, this.queuedCallBytes - removed.bytes);
                connection.pendingCallIds.delete(removed.message.id);
            }
        }
        this.queuedByConnection.delete(connection);
    }
    dequeueQueuedCall(connection, bytes) {
        this.queuedCallBytes = Math.max(0, this.queuedCallBytes - bytes);
        const counters = this.queuedByConnection.get(connection);
        if (counters) {
            counters.count = Math.max(0, counters.count - 1);
            counters.bytes = Math.max(0, counters.bytes - bytes);
            if (counters.count === 0) {
                this.queuedByConnection.delete(connection);
            }
        }
    }
    drainCallQueue() {
        while (this.callQueue.length > 0) {
            const next = this.callQueue[0];
            if (next.connection.socket.readyState !== ws_1.WebSocket.OPEN
                || !this.canStartOperation(next.connection)) {
                break;
            }
            this.callQueue.shift();
            this.dequeueQueuedCall(next.connection, next.bytes);
            void this.startCall(next.connection, next.message).catch(() => undefined);
        }
    }
    async handleCall(connection, message, frameBytes = 0) {
        var _a;
        if (connection.pendingCallIds.has(message.id) || connection.inflight.has(message.id)) {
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
        if (this.canStartOperation(connection)) {
            connection.pendingCallIds.add(message.id);
            await this.startCall(connection, message);
            return;
        }
        const counters = (_a = this.queuedByConnection.get(connection)) !== null && _a !== void 0 ? _a : { count: 0, bytes: 0 };
        const exceedsQueue = (this.maxQueuedCalls > 0 && counters.count >= this.maxQueuedCalls)
            || (this.maxQueuedBytes > 0 && counters.bytes + frameBytes > this.maxQueuedBytes)
            || (this.maxProcessQueuedCalls > 0 && this.callQueue.length >= this.maxProcessQueuedCalls)
            || (this.maxProcessQueuedBytes > 0 && this.queuedCallBytes + frameBytes > this.maxProcessQueuedBytes);
        if (exceedsQueue) {
            this.emitOverloaded(connection, message, 'call', 'queue_full');
            await connection.sendResult(message.id, {
                isErr: true,
                error: {
                    code: errors_1.QrpcErrorCode.OVERLOADED,
                    message: 'Server is overloaded; call queue is full.',
                    origin: 'remote',
                },
            });
            return;
        }
        counters.count++;
        counters.bytes += frameBytes;
        this.queuedByConnection.set(connection, counters);
        this.callQueue.push({ connection, message, bytes: frameBytes });
        this.queuedCallBytes += frameBytes;
        connection.pendingCallIds.add(message.id);
    }
    async startCall(connection, message) {
        var _a, _b, _c;
        var _d, _e;
        this.activeOperations++;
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
                maxAuditQueue: this.maxAuditQueue,
                logger: this.logger,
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
            connection.pendingCallIds.delete(message.id);
            this.activeOperations = Math.max(0, this.activeOperations - 1);
            this.drainCallQueue();
        }
    }
    handleNotify(connection, message, frameBytes = 0) {
        var _a, _b;
        if (!this.canStartOperation(connection)) {
            this.emitOverloaded(connection, message, 'notify', 'concurrency_full');
            return;
        }
        connection.notifyInFlight++;
        this.activeOperations++;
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
            maxAuditQueue: this.maxAuditQueue,
            logger: this.logger,
            kind: 'notify',
            policyInput,
        }).catch(() => undefined).finally(() => {
            connection.notifyInFlight = Math.max(0, connection.notifyInFlight - 1);
            this.activeOperations = Math.max(0, this.activeOperations - 1);
            this.drainCallQueue();
        });
    }
    async handleCancel(connection, message) {
        var _a;
        const entry = connection.inflight.get(message.id);
        if (!entry) {
            if (this.removeQueuedCall(connection, message.id)) {
                await connection.sendRaw({
                    v: wsProtocol_1.QRPC_PROTOCOL_VERSION,
                    type: 'cancel-ack',
                    id: message.id,
                    status: 'cancelled',
                });
                return;
            }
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