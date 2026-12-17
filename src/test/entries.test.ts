import assert from 'assert';

import * as client from '../client';
import * as server from '../server';
import * as protocol from '../protocol';

// Client entry exposes client-only APIs and must not pull server transports.
assert.strictEqual(typeof (client as any).clientFactory, 'function', 'clientFactory');
assert.strictEqual(typeof (client as any).QrpcClientFactory, 'function', 'QrpcClientFactory');
assert.strictEqual(typeof (client as any).FetchChannel, 'function', 'FetchChannel');
assert.strictEqual(typeof (client as any).WebSocketChannel, 'function', 'WebSocketChannel');
assert.strictEqual(typeof (client as any).AxoisChannel, 'function', 'AxoisChannel');
assert.strictEqual(typeof (client as any).DummyProtocol, 'function', 'DummyProtocol');
assert.strictEqual(typeof (client as any).createClientTransport, 'function', 'createClientTransport');
assert.strictEqual((client as any).QrpcWsServer, undefined, 'client entry has no QrpcWsServer');
assert.strictEqual((client as any).QrpcParser, undefined, 'client entry has no QrpcParser');

// Server entry exposes server-only APIs.
assert.strictEqual(typeof (server as any).Server, 'function', 'Server');
assert.strictEqual(typeof (server as any).qRPCServer, 'function', 'qRPCServer');
assert.strictEqual(typeof (server as any).QrpcServiceRegistry, 'function', 'QrpcServiceRegistry');
assert.strictEqual(typeof (server as any).QrpcParser, 'function', 'QrpcParser');
assert.strictEqual(typeof (server as any).QrpcWsServer, 'function', 'QrpcWsServer');
assert.strictEqual(typeof (server as any).HttpServerTransport, 'function', 'HttpServerTransport');
assert.strictEqual(typeof (server as any).dispatchRequest, 'function', 'dispatchRequest');
assert.strictEqual(typeof (server as any).dispatchCall, 'function', 'dispatchCall');
assert.strictEqual(typeof (server as any).validatePolicyOptions, 'function', 'validatePolicyOptions');
assert.strictEqual(typeof (server as any).createServerTransport, 'function', 'createServerTransport');
assert.strictEqual((server as any).FetchChannel, undefined, 'server entry has no FetchChannel');

// Protocol entry is environment agnostic.
assert.strictEqual(typeof (protocol as any).BinaryCodec.extractBinary, 'function', 'BinaryCodec.extractBinary');
assert.strictEqual(typeof (protocol as any).WsFrame.encodeFrame, 'function', 'WsFrame.encodeFrame');
assert.strictEqual(typeof (protocol as any).BINARY_PLACEHOLDER_PREFIX, 'string', 'placeholder prefix');
assert.strictEqual(typeof (protocol as any).encodeFrame, 'function', 'encodeFrame');

console.log('all entry point tests passed');
