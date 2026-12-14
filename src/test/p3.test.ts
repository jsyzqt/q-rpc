import assert from 'assert';

import { extractBinary, restoreBinary } from '../utils/binaryCodec';
import { checkVariableType, VariableCheckUnitType } from '../utils/typeCheck';
import { dispatchRequest } from '../remote-channel/dispatch';
import { QrpcErrorCode } from '../errors';
import { qRPCServer } from '../remote';
import { rpcRequest } from '../interfaces';

const makeRequest = (method: string, args: any[] = [], id = 'id'): rpcRequest => ({
    mjRPCClient: '0.1b',
    method,
    args,
    additionID: 'test',
    id,
});

const checkList: VariableCheckUnitType[] = [
    { name: 'mjRPCClient', type: 'string' },
    { name: 'method', type: 'string' },
    { name: 'args', type: 'array' },
    { name: 'additionID', type: 'string' },
    { name: 'id', type: 'string' },
];

class Service {
    async add(a: number, b: number) {
        return a + b;
    }

    async boom(): Promise<number> {
        throw new Error('boom');
    }
}

const main = async () => {
    // 1. extractBinary fast path: JSON-only payloads are not cloned.
    const plain = { a: 1, nested: { b: [1, 2, 3] } };
    const plainResult = extractBinary(plain);
    assert.strictEqual(plainResult.payload, plain, 'JSON-only payload returned as-is');
    assert.strictEqual(plainResult.binaries.length, 0, 'no binaries collected');

    // ...while payloads with binary are cloned and transformed.
    const withBinary = { a: Buffer.from([1, 2]) };
    const binaryResult = extractBinary(withBinary);
    assert.notStrictEqual(binaryResult.payload, withBinary, 'binary payload cloned');
    assert.strictEqual(typeof binaryResult.payload.a, 'string', 'binary replaced by placeholder');
    assert.strictEqual(binaryResult.binaries.length, 1, 'binary collected');

    // ...and Map/Set are still encoded/restored.
    const mapResult = extractBinary({ m: new Map([['x', 1]]) });
    assert.ok(restoreBinary(mapResult.payload, mapResult.binaries).m instanceof Map, 'Map restored');

    // Cycle detection still applies even when there is nothing to transform.
    const circular: any = {};
    circular.self = circular;
    assert.throws(() => extractBinary(circular), /circular structure/i, 'cycle rejected');

    // 2. Cached type check still validates correctly across repeated calls.
    const request = makeRequest('add');
    assert.strictEqual(checkVariableType(request, checkList), true);
    assert.strictEqual(checkVariableType(request, checkList), true);
    assert.throws(() => checkVariableType({ ...request, extra: 1 }, checkList), /Unexcept variable/);

    // 3. Shared dispatch helper.
    const server = new qRPCServer<Service>(new Service());
    assert.strictEqual((await dispatchRequest(server, makeRequest('add', [2, 3]))).remoteReturned, 5, 'dispatch success');

    const thrown = await dispatchRequest(server, makeRequest('boom'));
    assert.strictEqual(thrown.isErr, true, 'dispatch catches thrown error');
    assert.strictEqual(thrown.error?.code, QrpcErrorCode.INTERNAL_ERROR, 'thrown error code');
    assert.strictEqual(typeof thrown.error?.data, 'string', 'error serialized');

    const invalid = await dispatchRequest(server, { method: 'add', args: [1, 2] } as any);
    assert.strictEqual(invalid.isErr, true, 'invalid request rejected');
    assert.strictEqual(invalid.error?.code, QrpcErrorCode.INVALID_REQUEST, 'validation error code');

    console.log('all p3 optimization tests passed');
};

main().catch(e => {
    console.error(e);
    process.exit(1);
});
