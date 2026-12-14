"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.WebSocketChannel = void 0;
const errors_1 = require("../errors");
const wsFrame_1 = require("../utils/wsFrame");
const serializationError_1 = require("../utils/serializationError");
const WS_OPEN = 1;
const WS_HIGH_WATER_MARK = 1024 * 1024; // 1 MiB
const delay = (ms) => new Promise(resolve => {
    const timer = setTimeout(resolve, ms);
    if (typeof timer.unref === 'function') {
        timer.unref();
    }
});
/**
 * WebSocket transport channel.
 *
 * All calls are multiplexed over a single socket and correlated by
 * `rpcRequest.id`. Binary data travels in both directions via the scheme B frame
 * codec ({@link encodeFrame} / {@link decodeFrame}).
 *
 * Auto-reconnect can be set at construction time or changed later with
 * {@link setAutoReconnect}. In-flight calls are always rejected when the socket
 * drops; the auto-reconnect behaviour only keeps the connection alive for
 * subsequent calls.
 */
class WebSocketChannel {
    constructor(url, options = {}) {
        var _a, _b, _c, _d, _e, _f;
        this.url = url;
        this.type = 'websocket';
        this.supportsServerPush = true;
        this.pending = new Map();
        this.sendChain = Promise.resolve();
        this.closedByUser = false;
        this.reconnectAttempts = 0;
        this.autoReconnect = (_a = options.autoReconnect) !== null && _a !== void 0 ? _a : false;
        this.reconnectInterval = (_b = options.reconnectInterval) !== null && _b !== void 0 ? _b : 1000;
        this.maxReconnectAttempts = (_c = options.maxReconnectAttempts) !== null && _c !== void 0 ? _c : Infinity;
        this.requestTimeout = (_d = options.requestTimeout) !== null && _d !== void 0 ? _d : 30000;
        this.binaryType = (_e = options.binaryType) !== null && _e !== void 0 ? _e : 'blob';
        this.protocols = options.protocols;
        this.callbacks = { onOpen: options.onOpen, onClose: options.onClose, onError: options.onError };
        if (options.createSocket) {
            this.socketFactory = options.createSocket;
        }
        else {
            const Ctor = (_f = options.WebSocket) !== null && _f !== void 0 ? _f : (typeof WebSocket !== 'undefined' ? WebSocket : undefined);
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
    /**
     * Register the handler for server-initiated calls (push). The handler runs
     * locally and its return value is sent back to the server.
     */
    onCall(handler) {
        this.pushHandler = handler;
    }
    connect() {
        this.closedByUser = false;
        return this.ensureOpen();
    }
    async send(req) {
        const message = { kind: 'call', id: req.id, request: req };
        const frame = await (0, wsFrame_1.encodeFrame)(message);
        return new Promise((resolve, reject) => {
            const call = { resolve, reject };
            if (this.pending.has(req.id)) {
                reject(new errors_1.QrpcError({
                    code: errors_1.QrpcErrorCode.DUPLICATE_REQUEST_ID,
                    message: `Duplicate RPC id '${req.id}'.`,
                    origin: 'local',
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
            // The timeout above also covers connecting/reconnecting, so a stuck
            // connection can never leave the caller waiting forever.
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
    close(code, reason) {
        this.closedByUser = true;
        this.connecting = undefined;
        if (this.socket) {
            this.socket.close(code, reason);
        }
        this.rejectAll(new errors_1.QrpcError({
            code: errors_1.QrpcErrorCode.CONNECTION_CLOSED,
            message: 'WebSocket channel closed.',
            origin: 'local',
        }));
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
                    await delay(this.reconnectInterval);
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
                // Ignore close events from sockets that a reconnect already
                // replaced; otherwise they would reject the new connection's
                // in-flight calls and trigger a redundant reconnect.
                if (isCurrent) {
                    this.handleClose();
                }
            };
        });
    }
    handleMessage(data) {
        var _a;
        let message;
        try {
            message = (0, wsFrame_1.decodeFrame)(data, this.binaryType);
        }
        catch (e) {
            // Protocol corruption: fail fast so pending calls are rejected instead
            // of hanging until the request timeout.
            try {
                (_a = this.socket) === null || _a === void 0 ? void 0 : _a.close(1002, 'invalid frame');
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
            const call = this.pending.get(message.id);
            if (!call) {
                return;
            }
            this.pending.delete(message.id);
            if (call.timer) {
                clearTimeout(call.timer);
            }
            call.resolve(message.response);
            return;
        }
        if (message.kind === 'call') {
            void this.handleIncomingCall(message.id, message.request);
        }
    }
    async handleIncomingCall(id, request) {
        let response;
        if (!this.pushHandler) {
            response = {
                isErr: true,
                error: {
                    code: errors_1.QrpcErrorCode.METHOD_NOT_FOUND,
                    message: 'No server-push handler registered on this client.',
                    origin: 'remote',
                },
            };
        }
        else {
            try {
                response = await this.pushHandler(request);
            }
            catch (e) {
                if (e instanceof errors_1.QrpcError) {
                    response = { isErr: true, error: { ...e.toInfo(), origin: 'remote' } };
                }
                else {
                    response = {
                        isErr: true,
                        error: {
                            code: errors_1.QrpcErrorCode.INTERNAL_ERROR,
                            message: 'Error occours in server-push handler.',
                            origin: 'remote',
                            data: (0, serializationError_1.serializationError)(e),
                        },
                    };
                }
            }
        }
        try {
            const frame = await (0, wsFrame_1.encodeFrame)({ kind: 'result', id, response });
            await this.enqueueSend(async () => {
                if (!this.socket || this.socket.readyState !== WS_OPEN) {
                    return;
                }
                await this.waitForCapacity();
                if (this.socket && this.socket.readyState === WS_OPEN) {
                    this.socket.send(frame);
                }
            });
        }
        catch (e) {
            // Socket gone; drop the result.
        }
    }
    handleClose() {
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
    }
}
exports.WebSocketChannel = WebSocketChannel;
//# sourceMappingURL=websocket.js.map