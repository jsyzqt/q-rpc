"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DummyProtocol = void 0;
/**
 * In-memory channel used for testing / direct calls. Binary values are passed
 * through untouched because there is no serialization boundary.
 */
class DummyProtocol {
    constructor(cb) {
        this.cb = cb;
    }
    async send(obj) {
        return await this.cb(obj);
    }
}
exports.DummyProtocol = DummyProtocol;
//# sourceMappingURL=dummyProtocol.js.map