"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.WebSocketChannel = void 0;
const errors_1 = require("../errors");
const wsFrame_1 = require("../utils/wsFrame");
const serializationError_1 = require("../utils/serializationError");
const random_id_1 = require("../utils/random-id");
const wsProtocol_1 = require("../wsProtocol");
const WS_OPEN = 1;
const WS_HIGH_WATER_MARK = 1024 * 1024; // 1 MiB soft limit
const delay = (ms) => new Promise(resolve => {
    const timer = setTimeout(resolve, ms);
    if (typeof timer.unref === 'function') {
        timer.unref();
    }
});
/**
 * WebSocket transport channel using protocol v2.
 *
 * All calls are multiplexed over a single socket and correlated by id. The
 * channel supports server push (call), notify, cancel, heartbeat/ping-pong and
 * server-to-client streams.
 */
class WebSocketChannel {
    constructor(url, options = {}) {
        var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l;
        this.url = url;
        this.type = 'websocket';
        this.supportsServerPush = true;
        this.pending = new Map();
        this.cancelWaiters = new Map();
        this.streams = new Map();
        this.sendChain = Promise.resolve();
        this.closedByUser = false;
        this.reconnectAttempts = 0;
        this.autoReconnect = (_a = options.autoReconnect) !== null && _a !== void 0 ? _a : false;
        this.reconnectInterval = (_b = options.reconnectInterval) !== null && _b !== void 0 ? _b : 1000;
        this.maxReconnectInterval = (_c = options.maxReconnectInterval) !== null && _c !== void 0 ? _c : 30000;
        this.maxReconnectAttempts = (_d = options.maxReconnectAttempts) !== null && _d !== void 0 ? _d : Infinity;
        this.requestTimeout = (_e = options.requestTimeout) !== null && _e !== void 0 ? _e : 30000;
        this.binaryType = (_f = options.binaryType) !== null && _f !== void 0 ? _f : 'blob';
        this.maxPending = (_g = options.maxPending) !== null && _g !== void 0 ? _g : 1024;
        this.maxBufferedBytes = (_h = options.maxBufferedBytes) !== null && _h !== void 0 ? _h : 32 * 1024 * 1024;
        this.heartbeatInterval = (_j = options.heartbeatInterval) !== null && _j !== void 0 ? _j : 15000;
        this.heartbeatTimeout = (_k = options.heartbeatTimeout) !== null && _k !== void 0 ? _k : 5000;
        this.protocols = options.protocols;
        this.callbacks = { onOpen: options.onOpen, onClose: options.onClose, onError: options.onError };
        if (options.createSocket) {
            this.socketFactory = options.createSocket;
        }
        else {
            const Ctor = (_l = options.WebSocket) !== null && _l !== void 0 ? _l : (typeof WebSocket !== 'undefined' ? WebSocket : undefined);
            if (!Ctor) {
                throw new Error('WebSocketChannel requires a WebSocket implementation. In Node, pass options.WebSocket (e.g. from the "ws" package) or options.createSocket.');
            }
            this.socketFactory = (u, p) => new Ctor(u, p);
        }
    }
    setAutoReconnect(enabled) {
        this.autoReconnect = enabled;
    }
    getAutoReconnect() {
        return this.autoReconnect;
    }
    onCall(handler) {
        this.pushHandler = handler;
    }
    /** Register a handler for server-initiated one-way notifications. */
    onNotify(handler) {
        this.notifyHandler = handler;
    }
    /** Register a handler for server-initiated streams. */
    onStream(handler) {
        this.streamHandler = handler;
    }
    connect() {
        this.closedByUser = false;
        return this.ensureOpen();
    }
    async send(req, options) {
        var _a;
        const meta = { ...((_a = options === null || options === void 0 ? void 0 : options.meta) !== null && _a !== void 0 ? _a : {}) };
        if (this.requestTimeout > 0) {
            meta.timeout = this.requestTimeout;
        }
        if ((options === null || options === void 0 ? void 0 : options.taskId) !== undefined) {
            meta.taskId = options.taskId;
        }
        if ((options === null || options === void 0 ? void 0 : options.idempotencyKey) !== undefined) {
            meta.idempotencyKey = options.idempotencyKey;
        }
        if ((options === null || options === void 0 ? void 0 : options.deadline) !== undefined) {
            meta.deadline = options.deadline;
        }
        const message = {
            v: wsProtocol_1.QRPC_PROTOCOL_VERSION,
            type: 'call',
            id: req.id,
            service: req.additionID,
            method: req.method,
            args: req.args,
            meta: Object.keys(meta).length > 0 ? meta : undefined,
            capabilities: [wsProtocol_1.QRPC_CANCEL_CANCELLING_CAPABILITY],
        };
        const frame = await (0, wsFrame_1.encodeFrame)(message);
        return new Promise((resolve, reject) => {
            var _a;
            const call = { resolve, reject };
            if (this.pending.has(req.id)) {
                reject(new errors_1.QrpcError({
                    code: errors_1.QrpcErrorCode.DUPLICATE_REQUEST_ID,
                    message: `Duplicate RPC id '${req.id}'.`,
                    origin: 'local',
                }));
                return;
            }
            if (this.pending.size >= this.maxPending) {
                reject(new errors_1.QrpcError({
                    code: errors_1.QrpcErrorCode.OVERLOADED,
                    message: `Too many in-flight calls (${this.pending.size}).`,
                    origin: 'local',
                }));
                return;
            }
            if (this.socket && ((_a = this.socket.bufferedAmount) !== null && _a !== void 0 ? _a : 0) > this.maxBufferedBytes) {
                reject(new errors_1.QrpcError({
                    code: errors_1.QrpcErrorCode.OVERLOADED,
                    message: 'WebSocket send buffer is full.',
                    origin: 'transport',
                }));
                return;
            }
            if (this.requestTimeout > 0) {
                call.timer = setTimeout(() => {
                    if (this.pending.get(req.id) === call) {
                        this.pending.delete(req.id);
                        reject(new errors_1.QrpcError({
                            code: errors_1.QrpcErrorCode.TIMEOUT,
                            message: `WebSocket RPC timeout after ${this.requestTimeout}ms.`,
                            origin: 'transport',
                        }));
                    }
                }, this.requestTimeout);
            }
            this.pending.set(req.id, call);
            this.ensureOpen()
                .then(() => this.enqueueSend(async () => {
                if (this.pending.get(req.id) !== call) {
                    return;
                }
                await this.waitForCapacity();
                if (this.pending.get(req.id) !== call) {
                    return;
                }
                this.socket.send(frame);
            }))
                .catch(e => {
                if (this.pending.get(req.id) === call) {
                    this.pending.delete(req.id);
                    if (call.timer) {
                        clearTimeout(call.timer);
                    }
                    reject(e);
                }
            });
        });
    }
    /** Fire-and-forget notification (no result expected). */
    async notify(method, args = [], additionID = 'default') {
        const message = {
            v: wsProtocol_1.QRPC_PROTOCOL_VERSION,
            type: 'notify',
            service: additionID,
            method,
            args,
        };
        await this.sendRaw(message);
    }
    /** Request cooperative cancellation and await the final server ack. */
    async cancel(id, reason) {
        const existingWaiter = this.cancelWaiters.get(id);
        if (existingWaiter) {
            return existingWaiter.promise;
        }
        await this.ensureOpen();
        const message = {
            v: wsProtocol_1.QRPC_PROTOCOL_VERSION,
            type: 'cancel',
            id,
            reason,
        };
        const frame = await (0, wsFrame_1.encodeFrame)(message);
        let resolveWaiter;
        let rejectWaiter;
        const waiter = new Promise((resolve, reject) => {
            resolveWaiter = resolve;
            rejectWaiter = reject;
        });
        const timeout = this.requestTimeout > 0 ? this.requestTimeout : 30000;
        const entry = {
            promise: waiter,
            resolve: resolveWaiter,
            reject: rejectWaiter,
        };
        entry.timer = setTimeout(() => {
            if (this.cancelWaiters.get(id) === entry) {
                this.cancelWaiters.delete(id);
            }
            entry.reject(new errors_1.QrpcError({
                code: errors_1.QrpcErrorCode.TIMEOUT,
                message: `Cancel ack timeout after ${timeout}ms.`,
                origin: 'transport',
            }));
        }, timeout);
        this.cancelWaiters.set(id, entry);
        try {
            await this.enqueueSend(async () => {
                await this.waitForCapacity();
                this.socket.send(frame);
            });
        }
        catch (e) {
            if (this.cancelWaiters.get(id) === entry) {
                if (entry.timer) {
                    clearTimeout(entry.timer);
                }
                this.cancelWaiters.delete(id);
            }
            entry.reject(e);
        }
        const ack = await waiter;
        const call = this.pending.get(id);
        if (call && (ack.status === 'cancelled' || ack.status === 'unknown')) {
            this.pending.delete(id);
            if (call.timer) {
                clearTimeout(call.timer);
            }
            call.reject(new errors_1.QrpcError({
                code: errors_1.QrpcErrorCode.CANCELLED,
                message: `Call '${id}' cancelled.`,
                origin: 'local',
            }));
        }
        return ack;
    }
    getStats() {
        var _a;
        var _b;
        return {
            connected: !!this.socket && this.socket.readyState === WS_OPEN,
            pending: this.pending.size,
            bufferedAmount: (_b = (_a = this.socket) === null || _a === void 0 ? void 0 : _a.bufferedAmount) !== null && _b !== void 0 ? _b : 0,
            reconnectAttempts: this.reconnectAttempts,
        };
    }
    close(code, reason) {
        this.closedByUser = true;
        this.connecting = undefined;
        this.stopHeartbeat();
        if (this.socket) {
            this.socket.close(code, reason);
        }
        this.rejectAll(new errors_1.QrpcError({
            code: errors_1.QrpcErrorCode.CONNECTION_CLOSED,
            message: 'WebSocket channel closed.',
            origin: 'local',
        }));
    }
    enqueueSend(task) {
        const run = this.sendChain.then(task, task);
        this.sendChain = run.then(() => undefined, () => undefined);
        return run;
    }
    async waitForCapacity() {
        var _a;
        while (this.socket && ((_a = this.socket.bufferedAmount) !== null && _a !== void 0 ? _a : 0) > WS_HIGH_WATER_MARK) {
            if (this.socket.readyState !== WS_OPEN) {
                throw new errors_1.QrpcError({
                    code: errors_1.QrpcErrorCode.CONNECTION_CLOSED,
                    message: 'WebSocket connection closed.',
                    origin: 'transport',
                });
            }
            await delay(5);
        }
    }
    async sendRaw(message) {
        const frame = await (0, wsFrame_1.encodeFrame)(message);
        await this.enqueueSend(async () => {
            if (!this.socket || this.socket.readyState !== WS_OPEN) {
                throw new errors_1.QrpcError({
                    code: errors_1.QrpcErrorCode.CONNECTION_CLOSED,
                    message: 'WebSocket connection closed.',
                    origin: 'transport',
                });
            }
            await this.waitForCapacity();
            if (this.socket && this.socket.readyState === WS_OPEN) {
                this.socket.send(frame);
            }
        });
    }
    ensureOpen() {
        if (this.socket && this.socket.readyState === WS_OPEN) {
            return Promise.resolve();
        }
        if (this.connecting) {
            return this.connecting;
        }
        this.connecting = this.connectWithRetry();
        return this.connecting;
    }
    backoffDelay() {
        const exponent = Math.max(0, this.reconnectAttempts - 1);
        const base = Math.min(this.reconnectInterval * Math.pow(2, exponent), this.maxReconnectInterval);
        const jitter = 1 + (Math.random() * 0.4 - 0.2); // +/- 20%
        return Math.max(0, Math.round(base * jitter));
    }
    async connectWithRetry() {
        try {
            while (!this.closedByUser) {
                try {
                    await this.openOnce();
                    this.reconnectAttempts = 0;
                    return;
                }
                catch (e) {
                    if (!this.autoReconnect || this.reconnectAttempts >= this.maxReconnectAttempts) {
                        throw e;
                    }
                    this.reconnectAttempts++;
                    await delay(this.backoffDelay());
                }
            }
            throw new errors_1.QrpcError({
                code: errors_1.QrpcErrorCode.CONNECTION_CLOSED,
                message: 'WebSocket channel closed.',
                origin: 'transport',
            });
        }
        finally {
            this.connecting = undefined;
        }
    }
    openOnce() {
        return new Promise((resolve, reject) => {
            let settled = false;
            const socket = this.socketFactory(this.url, this.protocols);
            this.socket = socket;
            try {
                socket.binaryType = 'arraybuffer';
            }
            catch (e) {
                // Ignore implementations that do not allow setting binaryType.
            }
            socket.onopen = () => {
                var _a, _b;
                settled = true;
                this.startHeartbeat();
                (_b = (_a = this.callbacks).onOpen) === null || _b === void 0 ? void 0 : _b.call(_a);
                resolve();
            };
            socket.onmessage = (event) => this.handleMessage(event === null || event === void 0 ? void 0 : event.data);
            socket.onerror = (event) => {
                var _a, _b;
                (_b = (_a = this.callbacks).onError) === null || _b === void 0 ? void 0 : _b.call(_a, event);
                if (!settled) {
                    settled = true;
                    reject(new errors_1.QrpcError({
                        code: errors_1.QrpcErrorCode.CONNECTION_FAILED,
                        message: `WebSocket connection error: ${this.url}`,
                        origin: 'transport',
                    }));
                }
            };
            socket.onclose = (event) => {
                var _a, _b;
                const isCurrent = this.socket === socket;
                if (isCurrent) {
                    this.socket = undefined;
                }
                (_b = (_a = this.callbacks).onClose) === null || _b === void 0 ? void 0 : _b.call(_a, event);
                if (!settled) {
                    settled = true;
                    reject(new errors_1.QrpcError({
                        code: errors_1.QrpcErrorCode.CONNECTION_CLOSED,
                        message: `WebSocket connection closed before opening: ${this.url}`,
                        origin: 'transport',
                    }));
                    return;
                }
                if (isCurrent) {
                    this.handleClose();
                }
            };
        });
    }
    handleMessage(data) {
        var _a, _b, _c;
        var _d, _e, _f, _g;
        let message;
        try {
            message = (0, wsFrame_1.decodeFrame)(data, this.binaryType);
        }
        catch (e) {
            try {
                (_a = this.socket) === null || _a === void 0 ? void 0 : _a.close(1002, 'invalid frame');
            }
            catch (closeError) {
                // ignore
            }
            return;
        }
        if (!(0, wsProtocol_1.isQrpcMessageV2)(message)) {
            try {
                (_b = this.socket) === null || _b === void 0 ? void 0 : _b.close(1002, 'invalid message');
            }
            catch (closeError) {
                // ignore
            }
            return;
        }
        switch (message.type) {
            case 'result': {
                const call = this.pending.get(message.id);
                if (!call) {
                    return;
                }
                this.pending.delete(message.id);
                if (call.timer) {
                    clearTimeout(call.timer);
                }
                call.resolve(this.toRpcResponse(message));
                return;
            }
            case 'call': {
                const request = {
                    mjRPCClient: '2.0',
                    method: message.method,
                    args: (_d = message.args) !== null && _d !== void 0 ? _d : [],
                    additionID: (_e = message.service) !== null && _e !== void 0 ? _e : 'default',
                    id: message.id,
                };
                void this.handleIncomingCall(message.id, request);
                return;
            }
            case 'notify': {
                const request = {
                    mjRPCClient: '2.0',
                    method: message.method,
                    args: (_f = message.args) !== null && _f !== void 0 ? _f : [],
                    additionID: (_g = message.service) !== null && _g !== void 0 ? _g : 'default',
                    id: `notify_${(0, random_id_1.getUniqueID)()}`,
                };
                void this.handleIncomingNotify(request);
                return;
            }
            case 'ping': {
                void this.sendRaw({
                    v: wsProtocol_1.QRPC_PROTOCOL_VERSION,
                    type: 'pong',
                    id: message.id,
                }).catch(() => undefined);
                return;
            }
            case 'pong': {
                this.handlePong(message.id);
                return;
            }
            case 'cancel-ack': {
                if (message.status === 'cancelling') {
                    // Intermediate state: wait for the final cancel-ack.
                    return;
                }
                if (message.status === 'cancelled' || message.status === 'unknown') {
                    const call = this.pending.get(message.id);
                    if (call) {
                        this.pending.delete(message.id);
                        if (call.timer) {
                            clearTimeout(call.timer);
                        }
                        call.reject(new errors_1.QrpcError({
                            code: errors_1.QrpcErrorCode.CANCELLED,
                            message: `Call '${message.id}' cancelled.`,
                            origin: 'local',
                        }));
                    }
                }
                const entry = this.cancelWaiters.get(message.id);
                if (entry) {
                    if (entry.timer) {
                        clearTimeout(entry.timer);
                    }
                    this.cancelWaiters.delete(message.id);
                    entry.resolve(message);
                }
                return;
            }
            case 'stream-open': {
                this.handleStreamOpen(message);
                return;
            }
            case 'stream-data': {
                this.handleStreamData(message);
                return;
            }
            case 'stream-end': {
                this.handleStreamEnd(message);
                return;
            }
            case 'stream-cancel': {
                const state = this.streams.get(message.id);
                if (state) {
                    state.ended = true;
                    state.endError = {
                        code: errors_1.QrpcErrorCode.CONNECTION_CLOSED,
                        message: 'Stream cancelled by server.',
                        origin: 'remote',
                    };
                    (_c = state.endHandler) === null || _c === void 0 ? void 0 : _c.call(state, state.endError);
                    this.streams.delete(message.id);
                }
                return;
            }
            default:
                return;
        }
    }
    toRpcResponse(message) {
        if (message.error) {
            return { isErr: true, error: message.error };
        }
        return { isErr: false, remoteReturned: message.result };
    }
    async handleIncomingCall(id, request) {
        var _a;
        let result;
        if (!this.pushHandler) {
            result = {
                v: wsProtocol_1.QRPC_PROTOCOL_VERSION,
                type: 'result',
                id,
                error: {
                    code: errors_1.QrpcErrorCode.METHOD_NOT_FOUND,
                    message: 'No server-push handler registered on this client.',
                    origin: 'remote',
                },
            };
        }
        else {
            try {
                const response = await this.pushHandler(request);
                result = response.isErr
                    ? {
                        v: wsProtocol_1.QRPC_PROTOCOL_VERSION,
                        type: 'result',
                        id,
                        error: (_a = response.error) !== null && _a !== void 0 ? _a : {
                            code: errors_1.QrpcErrorCode.INTERNAL_ERROR,
                            message: 'Server push failed.',
                            origin: 'remote',
                        },
                    }
                    : {
                        v: wsProtocol_1.QRPC_PROTOCOL_VERSION,
                        type: 'result',
                        id,
                        result: response.remoteReturned,
                    };
            }
            catch (e) {
                result = {
                    v: wsProtocol_1.QRPC_PROTOCOL_VERSION,
                    type: 'result',
                    id,
                    error: e instanceof errors_1.QrpcError
                        ? { ...e.toInfo(), origin: 'remote' }
                        : {
                            code: errors_1.QrpcErrorCode.INTERNAL_ERROR,
                            message: 'Error occours in server-push handler.',
                            origin: 'remote',
                            data: (0, serializationError_1.serializationError)(e),
                        },
                };
            }
        }
        try {
            await this.sendRaw(result);
        }
        catch (e) {
            // Socket gone; drop the result.
        }
    }
    async handleIncomingNotify(request) {
        if (!this.notifyHandler) {
            return;
        }
        try {
            await this.notifyHandler(request);
        }
        catch (e) {
            // One-way notification: there is no result to return.
        }
    }
    handleStreamOpen(message) {
        const state = {
            stream: undefined,
            pendingData: [],
            ended: false,
        };
        const stream = {
            id: message.id,
            meta: message.meta,
            onData: handler => {
                state.dataHandler = handler;
                for (const item of state.pendingData) {
                    handler(item.data, item.seq);
                }
                state.pendingData = [];
            },
            onEnd: handler => {
                state.endHandler = handler;
                if (state.ended) {
                    handler(state.endError);
                }
            },
            cancel: () => {
                void this.sendRaw({
                    v: wsProtocol_1.QRPC_PROTOCOL_VERSION,
                    type: 'stream-cancel',
                    id: message.id,
                }).catch(() => undefined);
            },
        };
        state.stream = stream;
        this.streams.set(message.id, state);
        if (this.streamHandler) {
            this.streamHandler(stream);
        }
        else {
            stream.cancel();
        }
    }
    handleStreamData(message) {
        const state = this.streams.get(message.id);
        if (!state) {
            return;
        }
        if (state.dataHandler) {
            state.dataHandler(message.data, message.seq);
        }
        else {
            state.pendingData.push({ data: message.data, seq: message.seq });
        }
    }
    handleStreamEnd(message) {
        var _a;
        const state = this.streams.get(message.id);
        if (!state) {
            return;
        }
        state.ended = true;
        state.endError = message.error;
        (_a = state.endHandler) === null || _a === void 0 ? void 0 : _a.call(state, message.error);
        this.streams.delete(message.id);
    }
    startHeartbeat() {
        this.stopHeartbeat();
        if (this.heartbeatInterval <= 0) {
            return;
        }
        this.heartbeatTimer = setInterval(() => {
            if (this.pingId !== undefined) {
                return;
            }
            this.pingId = (0, random_id_1.getUniqueID)();
            void this.sendRaw({
                v: wsProtocol_1.QRPC_PROTOCOL_VERSION,
                type: 'ping',
                id: this.pingId,
            }).catch(() => undefined);
            this.heartbeatTimeoutTimer = setTimeout(() => {
                var _a;
                this.pingId = undefined;
                try {
                    (_a = this.socket) === null || _a === void 0 ? void 0 : _a.close(4000, 'heartbeat timeout');
                }
                catch (e) {
                    // ignore
                }
            }, this.heartbeatTimeout);
        }, this.heartbeatInterval);
        if (typeof this.heartbeatTimer.unref === 'function') {
            this.heartbeatTimer.unref();
        }
    }
    stopHeartbeat() {
        if (this.heartbeatTimer) {
            clearInterval(this.heartbeatTimer);
            this.heartbeatTimer = undefined;
        }
        if (this.heartbeatTimeoutTimer) {
            clearTimeout(this.heartbeatTimeoutTimer);
            this.heartbeatTimeoutTimer = undefined;
        }
        this.pingId = undefined;
    }
    handlePong(id) {
        if (id !== undefined && this.pingId !== undefined && id !== this.pingId) {
            return;
        }
        this.pingId = undefined;
        if (this.heartbeatTimeoutTimer) {
            clearTimeout(this.heartbeatTimeoutTimer);
            this.heartbeatTimeoutTimer = undefined;
        }
    }
    handleClose() {
        this.stopHeartbeat();
        this.rejectAll(new errors_1.QrpcError({
            code: errors_1.QrpcErrorCode.CONNECTION_CLOSED,
            message: 'WebSocket connection closed.',
            origin: 'transport',
        }));
        if (this.autoReconnect && !this.closedByUser) {
            this.connecting = this.connectWithRetry().catch(() => undefined);
        }
    }
    rejectAll(reason) {
        for (const call of this.pending.values()) {
            if (call.timer) {
                clearTimeout(call.timer);
            }
            call.reject(reason);
        }
        this.pending.clear();
        for (const waiter of this.cancelWaiters.values()) {
            if (waiter.timer) {
                clearTimeout(waiter.timer);
            }
            waiter.reject(reason);
        }
        this.cancelWaiters.clear();
    }
}
exports.WebSocketChannel = WebSocketChannel;
//# sourceMappingURL=websocket.js.map