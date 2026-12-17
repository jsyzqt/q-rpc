import assert from 'node:assert';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const root = path.resolve('.');
const esmRoot = await import(pathToFileURL(path.join(root, 'dist/esm/core.mjs')).href);
const esmServer = await import(pathToFileURL(path.join(root, 'dist/esm/server.mjs')).href);
const require = createRequire(import.meta.url);
const cjsRoot = require(path.join(root, 'dist/core.js'));
const cjsServer = require(path.join(root, 'dist/server.js'));

const entries = {
    esmRoot: { module: esmRoot, Server: esmRoot.qRPCServer, dispatchCall: esmRoot.dispatchCall, getContext: esmRoot.getRpcCallContext },
    esmServer: { module: esmServer, Server: esmServer.qRPCServer, dispatchCall: esmServer.dispatchCall, getContext: esmServer.getRpcCallContext },
    cjsRoot: { module: cjsRoot, Server: cjsRoot.qRPCServer, dispatchCall: cjsRoot.dispatchCall, getContext: cjsRoot.getRpcCallContext },
    cjsServer: { module: cjsServer, Server: cjsServer.qRPCServer, dispatchCall: cjsServer.dispatchCall, getContext: cjsServer.getRpcCallContext },
};

// All entry points must share one QrpcError/runtime class identity.
for (const name of Object.keys(entries)) {
    assert.strictEqual(entries[name].module.QrpcError, esmRoot.QrpcError, `${name} shares QrpcError class`);
    assert.strictEqual(entries[name].module.QrpcTaskRegistry, esmRoot.QrpcTaskRegistry, `${name} shares task runtime`);
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const request = (method, args = [], id, additionID = 'svc') => ({
    mjRPCClient: '2.0',
    method,
    args,
    additionID,
    id,
});
const readers = Object.fromEntries(Object.entries(entries).map(([name, entry]) => [name, entry.getContext]));

// 1. 4 x 4 context matrix, 30 concurrent requests per row.
for (const [sourceName, source] of Object.entries(entries)) {
    class ContextService {
        async check() {
            await delay(1);
            const result = {};
            for (const [readerName, getter] of Object.entries(readers)) {
                const ctx = getter();
                result[readerName] = ctx?.requestId ?? null;
            }
            return result;
        }
    }
    const server = new source.Server(new ContextService());
    const requests = Array.from({ length: 30 }, (_, index) => request('check', [], `r-${sourceName}-${index}`));
    const responses = await Promise.all(requests.map(req => source.dispatchCall(server, req, {
        transport: 'matrix',
        user: { id: `user-${sourceName}` },
    })));
    const counts = Object.fromEntries(Object.keys(readers).map(name => [name, 0]));
    responses.forEach((response, index) => {
        assert.strictEqual(response.isErr, false, `${sourceName} call ${index} succeeds`);
        const expected = `r-${sourceName}-${index}`;
        for (const readerName of Object.keys(readers)) {
            if (response.remoteReturned[readerName] === expected) {
                counts[readerName]++;
            }
        }
    });
    for (const readerName of Object.keys(readers)) {
        assert.strictEqual(counts[readerName], 30, `${sourceName} -> ${readerName} context 30/30`);
    }
    console.log(`matrix ${sourceName}: ${JSON.stringify(counts)}`);
}

// 2. Cross-entry protected task creation/query and cross-entry QrpcError code.
for (const [createName, createEntry] of Object.entries(entries)) {
    for (const [taskName, taskEntry] of Object.entries(entries)) {
        const policy = {
            resolveContext: input => {
                if (input?.token !== 'alice') {
                    throw new Error('bad token');
                }
                return { tenantId: 't1', userId: 'alice' };
            },
            beforeCall: () => undefined,
        };
        const taskPolicy = {
            getTaskScope: ({ context }) => `${context.tenantId}:${context.userId}`,
            authorizeTask: () => undefined,
        };
        const contextReader = createEntry.getContext;
        class ProtectedService {
            async work(value) {
                const ctx = contextReader();
                return {
                    value,
                    userId: ctx?.context?.userId,
                    tenantId: ctx?.context?.tenantId,
                    requestId: ctx?.requestId,
                };
            }

            async failCrossEntry() {
                throw new taskEntry.module.QrpcError({
                    code: taskEntry.module.QrpcErrorCode.FORBIDDEN,
                    message: 'cross-entry forbidden',
                    origin: 'remote',
                });
            }
        }
        const tasks = new esmServer.QrpcTaskRegistry();
        const registry = new esmServer.QrpcServiceRegistry()
            .register('svc', new createEntry.Server(new ProtectedService()))
            .register(esmServer.QRPC_TASK_SERVICE, new taskEntry.Server(new taskEntry.module.QrpcTaskService(tasks)));
        const common = {
            policy,
            taskPolicy,
            policyMode: 'required',
            policyInput: { token: 'alice' },
            taskRegistry: tasks,
        };
        const key = `cross-key-${createName}-${taskName}`;
        const created = await createEntry.dispatchCall(registry, request('work', ['payload'], `create-${createName}-${taskName}`), {
            ...common,
            idempotencyKey: key,
        });
        assert.strictEqual(created.isErr, false, `${createName} create with ${taskName} task service succeeds`);
        assert.strictEqual(created.remoteReturned.userId, 'alice', 'trusted identity available');
        assert.strictEqual(created.remoteReturned.tenantId, 't1', 'trusted tenant available');
        assert.ok(created.taskId, 'task id returned');

        const viewed = await createEntry.dispatchCall(
            registry,
            request('get', [created.taskId], `get-${createName}-${taskName}`, esmServer.QRPC_TASK_SERVICE),
            common,
        );
        assert.strictEqual(viewed.isErr, false, `${createName} query with ${taskName} task service succeeds`);
        assert.strictEqual(viewed.remoteReturned.status, 'succeeded', 'cross-entry task status');
        assert.strictEqual(viewed.remoteReturned.result.value, 'payload', 'cross-entry task result');

        const failed = await createEntry.dispatchCall(
            registry,
            request('failCrossEntry', [], `fail-${createName}-${taskName}`),
            common,
        );
        assert.strictEqual(failed.isErr, true, 'cross-entry error is an error');
        assert.strictEqual(
            failed.error?.code,
            esmRoot.QrpcErrorCode.FORBIDDEN,
            `${createName} dispatch preserves error code created in ${taskName}`,
        );
    }
}
console.log('all cross-entry runtime tests passed');
