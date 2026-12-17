import assert from 'node:assert';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const serverEntry = pathToFileURL(path.resolve('dist/esm/server.mjs')).href;
const {
    qRPCServer,
    QrpcServiceRegistry,
    QrpcTaskRegistry,
    QrpcTaskService,
    QRPC_TASK_SERVICE,
    dispatchCall,
    getRpcCallContext,
    getRpcContext,
} = await import(serverEntry);

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const request = (method, args = [], id = 'id', additionID = 'svc') => ({
    mjRPCClient: '2.0',
    method,
    args,
    additionID,
    id,
});

class ContextService {
    async inspect(label) {
        const before = getRpcCallContext();
        const transportBefore = getRpcContext();
        await wait(label === 'a' ? 20 : 2);
        const after = getRpcCallContext();
        const transportAfter = getRpcContext();
        return {
            label,
            requestIdBefore: before?.requestId,
            requestIdAfter: after?.requestId,
            transportBefore: transportBefore?.[0],
            transportAfter: transportAfter?.[0],
            legacy: this.__innerRpcObjects?.[0],
        };
    }

    async protectedWork(value) {
        const ctx = getRpcCallContext();
        return {
            value,
            userId: ctx?.context?.userId,
            tenantId: ctx?.context?.tenantId,
            requestId: ctx?.requestId,
        };
    }
}

// 1. ESM runtime must expose AsyncLocalStorage-backed call/transport context.
{
    const server = new qRPCServer(new ContextService());
    const response = await dispatchCall(server, request('inspect', ['single'], 'r1'), {
        transport: 'esm-test',
        extra: ['transport-A'],
        user: { id: 'alice' },
    });
    assert.strictEqual(response.isErr, false, 'ESM call succeeds');
    assert.deepStrictEqual(response.remoteReturned, {
        label: 'single',
        requestIdBefore: 'r1',
        requestIdAfter: 'r1',
        transportBefore: 'transport-A',
        transportAfter: 'transport-A',
        legacy: 'transport-A',
    }, 'ESM context is available before/after await');

    // 2. Concurrent ESM calls must not overwrite each other's context.
    const [a, b] = await Promise.all([
        dispatchCall(server, request('inspect', ['a'], 'ra'), {
            transport: 'esm-test',
            extra: ['transport-A'],
            user: { id: 'alice' },
        }),
        dispatchCall(server, request('inspect', ['b'], 'rb'), {
            transport: 'esm-test',
            extra: ['transport-B'],
            user: { id: 'bob' },
        }),
    ]);
    assert.strictEqual(a.remoteReturned.requestIdBefore, 'ra', 'A before');
    assert.strictEqual(a.remoteReturned.requestIdAfter, 'ra', 'A after');
    assert.strictEqual(a.remoteReturned.transportBefore, 'transport-A', 'A transport before');
    assert.strictEqual(a.remoteReturned.transportAfter, 'transport-A', 'A transport after');
    assert.strictEqual(b.remoteReturned.requestIdBefore, 'rb', 'B before');
    assert.strictEqual(b.remoteReturned.requestIdAfter, 'rb', 'B after');
    assert.strictEqual(b.remoteReturned.transportBefore, 'transport-B', 'B transport before');
    assert.strictEqual(b.remoteReturned.transportAfter, 'transport-B', 'B transport after');
}

// 3. Protected task service must see the same ESM context/scope runtime.
{
    const sessions = new Map([['alice', { tenantId: 't1', userId: 'alice' }]]);
    const policy = {
        resolveContext(input) {
            const session = sessions.get(input?.token ?? 'alice');
            if (!session) {
                throw new Error('missing session');
            }
            return session;
        },
        beforeCall() {
            return undefined;
        },
    };
    const taskPolicy = {
        getTaskScope({ context }) {
            return `${context.tenantId}:${context.userId}`;
        },
        authorizeTask() {
            return undefined;
        },
    };
    const business = new qRPCServer(new ContextService());
    const tasks = new QrpcTaskRegistry();
    const registry = new QrpcServiceRegistry()
        .register('svc', business)
        .register(QRPC_TASK_SERVICE, new qRPCServer(new QrpcTaskService(tasks)));
    const common = {
        policy,
        taskPolicy,
        policyMode: 'required',
        policyInput: { token: 'alice' },
        taskRegistry: tasks,
    };
    const created = await dispatchCall(registry, request('protectedWork', ['v'], 'create-1'), {
        ...common,
        idempotencyKey: 'esm-protected-key',
    });
    assert.strictEqual(created.isErr, false, 'ESM protected task succeeds');
    assert.strictEqual(created.remoteReturned.userId, 'alice', 'business sees trusted context');
    assert.strictEqual(created.remoteReturned.tenantId, 't1', 'business sees tenant');
    assert.ok(created.taskId, 'task id returned');

    const viewed = await dispatchCall(
        registry,
        request('get', [created.taskId], 'get-1', QRPC_TASK_SERVICE),
        common,
    );
    assert.strictEqual(viewed.isErr, false, 'ESM protected task service sees scoped task');
    assert.strictEqual(viewed.remoteReturned.status, 'succeeded', 'task status visible');
    assert.strictEqual(viewed.remoteReturned.result.value, 'v', 'task result visible');
}

console.log('all ESM runtime context tests passed');
