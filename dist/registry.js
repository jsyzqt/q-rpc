"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.QrpcServiceRegistry = void 0;
const remote_1 = require("./remote");
const errors_1 = require("./errors");
const DEFAULT_SERVICE_NAME = 'default';
const toDispatcher = (service, options) => {
    if (service && typeof service.parseMethod === 'function' && typeof service.checkRequestType === 'function') {
        return service;
    }
    return new remote_1.qRPCServer(service, options);
};
/**
 * Routes requests to different services by `rpcRequest.additionID`. Implements
 * the same {@link QrpcDispatcher} surface as `qRPCServer`, so it can be used
 * anywhere a single server can (HTTP middleware, WebSocket server, ...).
 */
class QrpcServiceRegistry {
    constructor() {
        this.dispatchers = new Map();
    }
    /** Register a service (object or existing qRPCServer) for an `additionID`. */
    register(additionID, service, options) {
        this.dispatchers.set(additionID, toDispatcher(service, options));
        return this;
    }
    /** Fallback service used when no `additionID` matches. */
    setDefault(service, options) {
        this.fallback = toDispatcher(service, options);
        return this;
    }
    has(additionID) {
        return this.dispatchers.has(additionID);
    }
    resolve(additionID) {
        var _a;
        return (_a = this.dispatchers.get(additionID)) !== null && _a !== void 0 ? _a : this.fallback;
    }
    resolveTarget(additionID) {
        const explicit = this.dispatchers.get(additionID);
        if (explicit) {
            return { dispatcher: explicit, service: additionID };
        }
        if (this.fallback) {
            return { dispatcher: this.fallback, service: DEFAULT_SERVICE_NAME };
        }
        return undefined;
    }
    resolveRoute(reqData) {
        const target = this.resolveTarget(reqData.additionID);
        if (!target) {
            return {
                service: reqData.additionID,
                method: reqData.method,
                found: false,
                callable: false,
            };
        }
        const resolver = target.dispatcher.resolveRoute;
        if (!resolver) {
            // Legacy custom dispatchers remain compatible when no policy is
            // configured; protected mode rejects them in validatePolicySupport().
            return {
                service: target.service,
                method: reqData.method,
                found: true,
                callable: true,
            };
        }
        const mapResult = (resolved) => ({
            service: target.service,
            method: resolved.method,
            found: resolved.found,
            callable: resolved.callable,
        });
        const result = resolver.call(target.dispatcher, reqData);
        if (result && typeof result.then === 'function') {
            return Promise.resolve(result).then(mapResult);
        }
        return mapResult(result);
    }
    validatePolicySupport() {
        const seen = new Set();
        const check = (dispatcher) => {
            if (seen.has(dispatcher)) {
                return;
            }
            seen.add(dispatcher);
            if (typeof dispatcher.validatePolicySupport === 'function') {
                dispatcher.validatePolicySupport();
                return;
            }
            if (typeof dispatcher.resolveRoute !== 'function') {
                throw new Error('Protected mode requires every registered dispatcher to provide resolveRoute().');
            }
        };
        for (const dispatcher of this.dispatchers.values()) {
            check(dispatcher);
        }
        if (this.fallback) {
            check(this.fallback);
        }
    }
    checkRequestType(reqData) {
        const dispatcher = this.resolve(reqData.additionID);
        // Unknown service: defer to parseMethod so the caller receives a
        // structured 404 instead of a generic validation error.
        return dispatcher ? dispatcher.checkRequestType(reqData) : true;
    }
    parseMethod(reqData, ...args) {
        const dispatcher = this.resolve(reqData.additionID);
        if (!dispatcher) {
            return Promise.resolve({
                isErr: true,
                error: {
                    code: errors_1.QrpcErrorCode.SERVICE_NOT_FOUND,
                    message: `No service registered for additionID '${reqData.additionID}'.`,
                    origin: 'remote',
                },
            });
        }
        return dispatcher.parseMethod(reqData, ...args);
    }
}
exports.QrpcServiceRegistry = QrpcServiceRegistry;
//# sourceMappingURL=registry.js.map