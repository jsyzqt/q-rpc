"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.WebSocketChannel = exports.FetchChannel = void 0;
exports.createClientTransport = createClientTransport;
const fetch_1 = require("./local-channel/fetch");
Object.defineProperty(exports, "FetchChannel", { enumerable: true, get: function () { return fetch_1.FetchChannel; } });
const websocket_1 = require("./local-channel/websocket");
Object.defineProperty(exports, "WebSocketChannel", { enumerable: true, get: function () { return websocket_1.WebSocketChannel; } });
function createClientTransport(options) {
    if (options.type === 'websocket') {
        return new websocket_1.WebSocketChannel(options.url, options);
    }
    return new fetch_1.FetchChannel(options.url, options);
}
//# sourceMappingURL=transport-client.js.map