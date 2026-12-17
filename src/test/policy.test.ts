import assert from 'assert';
import express from 'express';
import http from 'http';
import { WebSocket, WebSocketServer } from 'ws';

import { qRPCServer, getRpcCallContext } from '../remote';
import { QrpcServiceRegistry } from '../registry';
import { QrpcTaskRegistry, QrpcTaskService, QRPC_TASK_SERVICE } from '../tasks';
import { QrpcError, QrpcErrorCode } from '../errors';
import { dispatchCall } from '../remote-channel/dispatch';
import { HttpServerTransport } from '../remote-channel/httpServer';
import { QrpcParser } from '../remote-channel/qrpcParser';
import { QrpcWsServer } from '../remote-channel/wsServer';
import { QrpcClientFactory } from '../local';
import { FetchChannel } from '../local-channel/fetch';
import { WebSocketChannel } from '../local-channel/websocket';
import { Call, Outcome, ServerPolicy, TaskPolicy } from '../policy';
import { QrpcDispatcher, rpcRequest } from '../interfaces';
import { encodeFrame, decodeFrame, toUint8Array } from '../utils/wsFrame';

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

const waitFor = async (predicate: () => boolean, timeoutMs = 1000): Promise<void> => {
    const deadline = Date.now() + timeoutMs;
    while (!predicate()) {
        if (Date.now() >= deadline) {
            throw new Error('Timed out waiting for condition.');
        }
        await wait(5);
    }
};

const makeRequest = (
    method: string,
    args: any[] = [],
    additionID = 'svc',
    id = 'req-1',
): rpcRequest => ({
    mjRPCClient: '2.0',
    method,
    args,
    additionID,
    id,
});

type Identity = { tenantId: string; userId: string; role: string };
type Session = { userId: string; active: boolean; role: string; delayMs?: number };

class DemoService {
    public calls: Record<string, number> = {};
    public notifications: any[] = [];
    public lastContext: any;

    private record(method: string): any {
        this.calls[method] = (this.calls[method] ?? 0) + 1;
        this.lastContext = getRpcCallContext();
        return this.lastContext;
    }

    async read(value: string = 'ok') {
        const ctx = this.record('read');
        await wait(5);
        return {
            value,
            userId: ctx?.context?.userId,
            metaOwner: ctx?.meta?.owner,
            legacyUser: ctx?.user?.id,
            kind: ctx?.kind,
        };
    }

    async write(value: string = 'x') {
        this.record('write');
        return `written:${value}`;
    }

    async echoBytes(buf: any) {
        this.record('echoBytes');
        return Buffer.from(buf);
    }

    async notifyOnly(value: any) {
        this.record('notifyOnly');
        this.notifications.push(value);
    }
}

const createTaskPolicy = (): TaskPolicy<Identity> => ({
    getTaskScope: ({ context }) => `${context.tenantId}:${context.userId}`,
    getTaskResourceId: () => undefined,
    authorizeTask: () => undefined,
});

const makeSessions = (): Map<string, Session> => new Map([
    ['alice', { userId: 'alice', active: true, role: 'admin' }],
    ['bob', { userId: 'bob', active: true, role: 'user' }],
]);

const makePolicy = (
    sessions: Map<string, Session>,
    hooks: {
        resolveCalls?: string[];
        beforeCalls?: Call<Identity>[];
        afterCalls?: Array<{ call: Call<Identity>; outcome: Outcome }>;
        beforeOverride?: (call: Call<Identity>) => any;
    } = {},
): ServerPolicy<Identity, any> => ({
    async resolveContext(input: any) {
        hooks.resolveCalls?.push(String(input.transport ?? 'direct'));
        const token = input?.transport === 'http'
            ? String(input.req?.headers?.['x-session'] ?? '')
            : input?.transport === 'websocket'
                ? String(input.connectionContext?.sessionId ?? '')
                : String(input?.token ?? '');
        const session = sessions.get(token);
        if (!session || !session.active) {
            throw new QrpcError({
                code: QrpcErrorCode.UNAUTHORIZED,
                message: 'Invalid session.',
                origin: 'remote',
            });
        }
        if (session.delayMs) {
            await wait(session.delayMs);
        }
        return {
            tenantId: 't1',
            userId: session.userId,
            role: session.role,
        };
    },
    async beforeCall(call) {
        hooks.beforeCalls?.push(call);
        if (hooks.beforeOverride) {
            await hooks.beforeOverride(call);
            return;
        }
        if (call.meta?.deny === true) {
            throw new QrpcError({
                code: QrpcErrorCode.FORBIDDEN,
                message: 'Denied by metadata.',
                origin: 'remote',
            });
        }
        if (call.method === 'write' && call.context.role !== 'admin') {
            throw new QrpcError({
                code: QrpcErrorCode.FORBIDDEN,
                message: 'write denied',
                origin: 'remote',
                data: { secret: 'must-not-leak' },
            });
        }
    },
    async afterCall(call, outcome) {
        hooks.afterCalls?.push({ call, outcome });
    },
    mapLegacyUser(context) {
        return { id: context.userId };
    },
});

const main = async () => {
    // 1. Direct dispatch: trusted identity, legacy mapping, frozen call view and hooks.
    {
        const sessions = makeSessions();
        const service = new DemoService();
        const server = new qRPCServer<DemoService>(service);
        const hooks = {
            resolveCalls: [] as string[],
            beforeCalls: [] as Call<Identity>[],
            afterCalls: [] as Array<{ call: Call<Identity>; outcome: Outcome }>,
        };
        const policy = makePolicy(sessions, hooks);
        const taskPolicy = createTaskPolicy();
        const options = {
            transport: 'unit',
            policy,
            taskPolicy,
            policyMode: 'required' as const,
            policyInput: { token: 'alice' },
            meta: { owner: 'mallory' },
        };

        const response = await dispatchCall(server, makeRequest('read', ['hello']), options);
        assert.strictEqual(response.isErr, false, 'allowed call succeeds');
        assert.strictEqual(response.remoteReturned.userId, 'alice', 'server identity used');
        assert.strictEqual(response.remoteReturned.metaOwner, 'mallory', 'client meta stays a hint');
        assert.strictEqual(response.remoteReturned.legacyUser, 'alice', 'legacy user mapped from server context');
        assert.strictEqual(response.remoteReturned.kind, 'call', 'call kind exposed');

        assert.strictEqual(hooks.resolveCalls.length, 1, 'resolveContext ran once');
        assert.strictEqual(hooks.beforeCalls.length, 1, 'beforeCall ran once');
        const view = hooks.beforeCalls[0];
        assert.strictEqual(Object.isFrozen(view), true, 'policy call view is immutable');
        assert.strictEqual(Object.isFrozen(view.context), true, 'context snapshot is immutable');
        assert.strictEqual(Object.isFrozen(view.args), true, 'args snapshot is immutable');
        assert.strictEqual(view.service, 'svc', 'canonical service in call view');
        assert.strictEqual(view.method, 'read', 'method in call view');
        assert.strictEqual(hooks.afterCalls.length, 1, 'afterCall ran once');
        assert.strictEqual(hooks.afterCalls[0].outcome.status, 'ok', 'outcome ok');
        assert.strictEqual(hooks.afterCalls[0].outcome.replayed, false, 'not replayed');
    }

    // 2. Concurrent identities do not overwrite each other.
    {
        const sessions = makeSessions();
        const alice = sessions.get('alice')!;
        const bob = sessions.get('bob')!;
        alice.delayMs = 20;
        bob.delayMs = 2;
        const service = new DemoService();
        const server = new qRPCServer<DemoService>(service);
        const policy = makePolicy(sessions, {});
        const taskPolicy = createTaskPolicy();

        const [a, b] = await Promise.all([
            dispatchCall(server, makeRequest('read', ['a']), {
                policy,
                taskPolicy,
                policyInput: { token: 'alice' },
                meta: { owner: 'bob' },
            }),
            dispatchCall(server, makeRequest('read', ['b']), {
                policy,
                taskPolicy,
                policyInput: { token: 'bob' },
                meta: { owner: 'alice' },
            }),
        ]);
        assert.strictEqual(a.remoteReturned.userId, 'alice', 'concurrent alice identity');
        assert.strictEqual(b.remoteReturned.userId, 'bob', 'concurrent bob identity');
        assert.strictEqual(a.remoteReturned.metaOwner, 'bob', 'alice meta hint preserved');
        assert.strictEqual(b.remoteReturned.metaOwner, 'alice', 'bob meta hint preserved');
    }

    // 3. resolveContext failure: UNAUTHORIZED, no business/hook side effects.
    {
        const sessions = makeSessions();
        const service = new DemoService();
        const server = new qRPCServer<DemoService>(service);
        const hooks = {
            beforeCalls: [] as Call<Identity>[],
            afterCalls: [] as Array<{ call: Call<Identity>; outcome: Outcome }>,
        };
        const policy = makePolicy(sessions, hooks);
        const response = await dispatchCall(server, makeRequest('read'), {
            policy,
            taskPolicy: createTaskPolicy(),
            policyMode: 'required',
            policyInput: { token: 'unknown' },
        });
        assert.strictEqual(response.isErr, true, 'unknown session rejected');
        assert.strictEqual(response.error?.code, QrpcErrorCode.UNAUTHORIZED, 'unauthorized code');
        assert.strictEqual(service.calls.read ?? 0, 0, 'business not executed');
        assert.strictEqual(hooks.beforeCalls.length, 0, 'beforeCall skipped');
        assert.strictEqual(hooks.afterCalls.length, 0, 'afterCall skipped before beforeCall');
    }

    // 4. beforeCall rejection is sanitized, carries a rejected outcome and blocks execution.
    {
        const sessions = makeSessions();
        const service = new DemoService();
        const server = new qRPCServer<DemoService>(service);
        const hooks = {
            afterCalls: [] as Array<{ call: Call<Identity>; outcome: Outcome }>,
        };
        const policy = makePolicy(sessions, hooks);
        const response = await dispatchCall(server, makeRequest('write', ['x']), {
            policy,
            taskPolicy: createTaskPolicy(),
            policyMode: 'required',
            policyInput: { token: 'bob' },
        });
        assert.strictEqual(response.isErr, true, 'write denied');
        assert.strictEqual(response.error?.code, QrpcErrorCode.FORBIDDEN, 'forbidden code');
        assert.strictEqual(response.error?.message, 'write denied', 'safe rejection message kept');
        assert.strictEqual(response.error?.data, undefined, 'policy error data stripped');
        assert.strictEqual(service.calls.write ?? 0, 0, 'business not executed');
        assert.strictEqual(hooks.afterCalls.length, 1, 'afterCall called for rejection');
        assert.strictEqual(hooks.afterCalls[0].outcome.status, 'rejected', 'rejected outcome');
        assert.strictEqual(hooks.afterCalls[0].outcome.code, QrpcErrorCode.FORBIDDEN, 'outcome code');
    }

    // 5. beforeCall timeout / non-Qrpc error / late rejection are isolated.
    {
        const sessions = makeSessions();
        const service = new DemoService();
        const server = new qRPCServer<DemoService>(service);
        const afterCalls: Outcome[] = [];
        const policy = makePolicy(sessions, {
            beforeOverride: call => {
                if (call.method === 'read') {
                    return new Promise<void>((_resolve, reject) => {
                        setTimeout(() => reject(new Error('late hook failure')), 40);
                    });
                }
                if (call.method === 'write') {
                    throw new Error('internal policy failure');
                }
            },
        });
        const originalAfter = policy.afterCall;
        policy.afterCall = async (_call, outcome) => {
            afterCalls.push(outcome);
            await originalAfter?.call(policy, _call, outcome);
        };
        const taskPolicy = createTaskPolicy();

        const timedOut = await dispatchCall(server, makeRequest('read'), {
            policy,
            taskPolicy,
            policyTimeoutMs: 10,
            policyInput: { token: 'alice' },
        });
        assert.strictEqual(timedOut.error?.code, QrpcErrorCode.TIMEOUT, 'hook timeout code');
        assert.strictEqual(service.calls.read ?? 0, 0, 'timed out request not executed');
        assert.deepStrictEqual(afterCalls.map(o => o.status), ['rejected'], 'timeout outcome rejected');

        const failed = await dispatchCall(server, makeRequest('write'), {
            policy,
            taskPolicy,
            policyInput: { token: 'alice' },
        });
        assert.strictEqual(failed.error?.code, QrpcErrorCode.INTERNAL_ERROR, 'internal failure code');
        assert.strictEqual(failed.error?.message, 'Call authorization failed.', 'generic sanitized message');
        assert.strictEqual(failed.error?.data, undefined, 'no internal data leaked');
        assert.strictEqual(service.calls.write ?? 0, 0, 'failed request not executed');
        await wait(60);
    }

    // 6. afterCall and metrics failures never change a successful result.
    {
        const sessions = makeSessions();
        const service = new DemoService();
        const server = new qRPCServer<DemoService>(service);
        const policy = makePolicy(sessions, {});
        let afterCalls = 0;
        policy.afterCall = async () => {
            afterCalls++;
            throw new Error('audit failure');
        };
        const metrics: any = {
            onMetric(event: any) {
                if (event.name === 'qrpc_call_total') {
                    throw new Error('metrics sync failure');
                }
                if (event.name === 'qrpc_call_duration_ms') {
                    return Promise.reject(new Error('metrics async failure'));
                }
            },
        };
        const response = await dispatchCall(server, makeRequest('read', ['ok']), {
            policy,
            taskPolicy: createTaskPolicy(),
            metrics,
            policyInput: { token: 'alice' },
        });
        assert.strictEqual(response.isErr, false, 'business result preserved');
        assert.strictEqual(response.remoteReturned.value, 'ok', 'result value preserved');
        assert.strictEqual(afterCalls, 1, 'afterCall invoked once despite failure');
        await wait(10);
    }

    // 7. afterCall timeout does not block forever or alter the result.
    {
        const sessions = makeSessions();
        const service = new DemoService();
        const server = new qRPCServer<DemoService>(service);
        const policy = makePolicy(sessions, {});
        policy.afterCall = () => new Promise<void>(() => undefined);
        const before = Date.now();
        const response = await dispatchCall(server, makeRequest('read'), {
            policy,
            taskPolicy: createTaskPolicy(),
            policyInput: { token: 'alice' },
            afterCallTimeoutMs: 15,
        });
        assert.strictEqual(response.isErr, false, 'result succeeds');
        assert.ok(Date.now() - before < 500, 'afterCall bounded');
    }

    // 8. Policy runs before task lookup/replay, and invalid routes never replay.
    {
        const sessions = makeSessions();
        const service = new DemoService();
        const server = new qRPCServer<DemoService>(service);
        const registry = new QrpcServiceRegistry().register('svc', server);
        const tasks = new QrpcTaskRegistry();
        const policy = makePolicy(sessions, {});
        const taskPolicy = createTaskPolicy();
        const common = {
            policy,
            taskPolicy,
            policyMode: 'required' as const,
            taskRegistry: tasks,
            policyInput: { token: 'alice' },
        };
        const first = await dispatchCall(registry, makeRequest('read'), {
            ...common,
            idempotencyKey: 'task-key-1',
        });
        assert.strictEqual(first.isErr, false, 'task created');
        assert.strictEqual(service.calls.read, 1, 'business ran once');

        const denied = await dispatchCall(registry, makeRequest('read'), {
            ...common,
            meta: { deny: true },
            idempotencyKey: 'task-key-1',
        });
        assert.strictEqual(denied.isErr, true, 'denied replay rejected');
        assert.strictEqual(denied.error?.code, QrpcErrorCode.FORBIDDEN, 'denied replay code');
        assert.strictEqual(service.calls.read, 1, 'denied call did not replay or execute');

        const invalid = await dispatchCall(registry, {
            ...makeRequest('read'),
            args: 'not-an-array' as any,
        }, {
            ...common,
            idempotencyKey: 'task-key-1',
        });
        assert.strictEqual(invalid.error?.code, QrpcErrorCode.INVALID_REQUEST, 'invalid request rejected first');
        assert.strictEqual(service.calls.read, 1, 'invalid request did not replay');

        const unknown = await dispatchCall(registry, makeRequest('read', [], 'nope'), {
            ...common,
            idempotencyKey: 'task-key-1',
        });
        assert.strictEqual(unknown.error?.code, QrpcErrorCode.SERVICE_NOT_FOUND, 'unknown route rejected');
        assert.strictEqual(service.calls.read, 1, 'unknown route did not replay');
    }

    // 9. Policy configuration validation and fail-closed custom dispatcher.
    {
        const sessions = makeSessions();
        const service = new DemoService();
        const server = new qRPCServer<DemoService>(service);
        const policy = makePolicy(sessions, {});
        const taskPolicy = createTaskPolicy();

        assert.throws(
            () => new HttpServerTransport(server, {
                dispatchOptions: { policy, policyMode: 'required' },
            }),
            /both policy and taskPolicy/,
            'partial policy config fails at startup',
        );
        assert.throws(
            () => QrpcParser.rpc(server, undefined, undefined, {
                taskPolicy,
                policyMode: 'required',
            }),
            /both policy and taskPolicy/,
            'taskPolicy without policy fails at startup',
        );
        assert.throws(
            () => new HttpServerTransport(server, {
                dispatchOptions: {
                    policy: { resolveContext: () => ({}), beforeCall: undefined as any },
                    taskPolicy,
                    policyMode: 'required',
                },
            }),
            /beforeCall must be a function/,
            'missing hook fails at startup',
        );
        assert.throws(
            () => QrpcParser.rpc(server, undefined, undefined, {
                policy,
                taskPolicy,
                policyTimeoutMs: -1,
            }),
            /policyTimeoutMs/,
            'invalid timeout fails at startup',
        );

        let customCalls = 0;
        const custom: QrpcDispatcher = {
            checkRequestType: () => true,
            async parseMethod() {
                customCalls++;
                return { isErr: false, remoteReturned: 'ok' };
            },
        };
        assert.throws(
            () => new HttpServerTransport(custom, {
                dispatchOptions: { policy, taskPolicy, policyMode: 'required' },
            }),
            /resolveRoute/,
            'custom dispatcher without route adapter fails at startup',
        );
        const direct = await dispatchCall(custom, makeRequest('read'), {
            policy,
            taskPolicy,
            policyMode: 'required',
            policyInput: { token: 'alice' },
        });
        assert.strictEqual(direct.error?.code, QrpcErrorCode.INTERNAL_ERROR, 'direct custom dispatcher fails closed');
        assert.strictEqual(customCalls, 0, 'custom dispatcher not executed');

        let adaptedCalls = 0;
        const adapted: QrpcDispatcher = {
            checkRequestType: () => true,
            resolveRoute: (req) => ({
                service: req.additionID,
                method: req.method,
                found: true,
                callable: true,
            }),
            async parseMethod() {
                adaptedCalls++;
                return { isErr: false, remoteReturned: 'adapted' };
            },
        };
        const adaptedResponse = await dispatchCall(adapted, makeRequest('read'), {
            policy,
            taskPolicy,
            policyMode: 'required',
            policyInput: { token: 'alice' },
        });
        assert.strictEqual(adaptedResponse.remoteReturned, 'adapted', 'route adapter works');
        assert.strictEqual(adaptedCalls, 1, 'adapted dispatcher executes');
    }

    // 10. Canonical route resolution, default service, whitelist and no side effects.
    {
        const sessions = makeSessions();
        const service = new DemoService();
        const restricted = new qRPCServer<DemoService>(service, { methods: ['read'] });
        const fallbackService = new DemoService();
        const fallback = new qRPCServer<DemoService>(fallbackService);
        const registry = new QrpcServiceRegistry()
            .register('svc', restricted)
            .setDefault(fallback);
        const hooks = {
            beforeCalls: [] as Call<Identity>[],
            afterCalls: [] as Array<{ call: Call<Identity>; outcome: Outcome }>,
        };
        const policy = makePolicy(sessions, hooks);
        const taskPolicy = createTaskPolicy();
        const common = {
            policy,
            taskPolicy,
            policyMode: 'required' as const,
            policyInput: { token: 'alice' },
        };

        const allowed = await dispatchCall(registry, makeRequest('read', [], 'svc'), common);
        assert.strictEqual(allowed.isErr, false, 'whitelisted method allowed');
        assert.strictEqual(hooks.beforeCalls[0].service, 'svc', 'canonical registered service');

        const blocked = await dispatchCall(registry, makeRequest('write', [], 'svc'), common);
        assert.strictEqual(blocked.error?.code, QrpcErrorCode.METHOD_NOT_FOUND, 'blocked method');
        assert.strictEqual(service.calls.write ?? 0, 0, 'blocked method not executed');
        assert.strictEqual(hooks.beforeCalls.length, 1, 'blocked method skipped beforeCall');

        const fallbackResult = await dispatchCall(registry, makeRequest('read', [], 'alias'), common);
        assert.strictEqual(fallbackResult.isErr, false, 'fallback service resolves');
        assert.strictEqual(hooks.beforeCalls[1].service, 'default', 'fallback uses canonical service name');
        assert.strictEqual(fallbackService.calls.read, 1, 'fallback executed');

        const strictRegistry = new QrpcServiceRegistry().register('svc', restricted);
        const unknown = await dispatchCall(strictRegistry, makeRequest('read', [], 'missing'), common);
        assert.strictEqual(unknown.error?.code, QrpcErrorCode.SERVICE_NOT_FOUND, 'unknown service not found');
        assert.strictEqual(hooks.beforeCalls.length, 2, 'unknown service skipped beforeCall');

        const invalid = await dispatchCall(registry, { ...makeRequest('read', [], 'svc'), method: 123 as any }, common);
        assert.strictEqual(invalid.error?.code, QrpcErrorCode.INVALID_REQUEST, 'invalid request rejected');
        assert.strictEqual(hooks.beforeCalls.length, 2, 'invalid request skipped beforeCall');
    }

    // 11. Internal helper methods of the built-in task service are not remotely callable.
    {
        const tasks = new QrpcTaskRegistry();
        const registry = new QrpcServiceRegistry()
            .register(QRPC_TASK_SERVICE, new QrpcTaskService(tasks));
        const response = await dispatchCall(registry, makeRequest('owner', [], QRPC_TASK_SERVICE));
        assert.strictEqual(response.isErr, true, 'task service.owner not callable');
        assert.strictEqual(response.error?.code, QrpcErrorCode.METHOD_NOT_FOUND, 'internal helper hidden');
    }

    // 12. HTTP JSON and multipart use the same per-request policy.
    {
        const sessions = makeSessions();
        const service = new DemoService();
        const server = new qRPCServer<DemoService>(service);
        const hooks = {
            resolveCalls: [] as string[],
            beforeCalls: [] as Call<Identity>[],
            afterCalls: [] as Array<{ call: Call<Identity>; outcome: Outcome }>,
        };
        const policy = makePolicy(sessions, hooks);
        const app = express();
        const transport = new HttpServerTransport(server, {
            dispatchOptions: {
                policy,
                taskPolicy: createTaskPolicy(),
                policyMode: 'required',
            },
        });
        app.post('/rpc', transport.middleware);
        const httpServer = app.listen(0, '127.0.0.1');
        await new Promise<void>(resolve => httpServer.once('listening', () => resolve()));
        const port = (httpServer.address() as any).port;
        const url = `http://127.0.0.1:${port}/rpc`;
        try {
            const jsonClient = new QrpcClientFactory(
                new FetchChannel(url, { mode: 'json', headers: { 'x-session': 'bob' } }),
                'svc',
            );
            const jsonResult = await jsonClient.call<any>('read', ['json'], {
                meta: { owner: 'mallory' },
            });
            assert.strictEqual(jsonResult.userId, 'bob', 'HTTP JSON identity from header');
            assert.strictEqual(jsonResult.metaOwner, 'mallory', 'HTTP meta hint preserved');
            assert.strictEqual(service.calls.read, 1, 'HTTP JSON business executed once');

            await assert.rejects(
                () => jsonClient.call('write', ['x']),
                (e: any) => e instanceof QrpcError && e.code === QrpcErrorCode.FORBIDDEN,
                'HTTP JSON policy denial',
            );
            assert.strictEqual(service.calls.write ?? 0, 0, 'HTTP JSON denied write not executed');

            const multipartClient = new QrpcClientFactory(
                new FetchChannel(url, { mode: 'multipart', headers: { 'x-session': 'bob' } }),
                'svc',
            );
            const echoed = await multipartClient.call<any>('echoBytes', [Buffer.from([1, 2, 3])]);
            assert.deepStrictEqual([...echoed], [1, 2, 3], 'HTTP multipart allowed');
            await assert.rejects(
                () => multipartClient.call('write', ['x']),
                (e: any) => e instanceof QrpcError && e.code === QrpcErrorCode.FORBIDDEN,
                'HTTP multipart policy denial',
            );
            assert.strictEqual(service.calls.write ?? 0, 0, 'HTTP multipart denied write not executed');
            assert.ok(hooks.resolveCalls.filter(t => t === 'http').length >= 4, 'resolveContext ran per HTTP request');

            const noHeader = new QrpcClientFactory(new FetchChannel(url, { mode: 'json' }), 'svc');
            await assert.rejects(
                () => noHeader.call('read', ['x']),
                (e: any) => e instanceof QrpcError && e.code === QrpcErrorCode.UNAUTHORIZED,
                'HTTP missing session rejected',
            );
            assert.strictEqual(service.calls.read, 1, 'HTTP unauthorized read not executed');
        } finally {
            await new Promise<void>(resolve => httpServer.close(() => resolve()));
        }
    }

    // 13. WebSocket per-request context, revocation, notify policy and task rejection.
    {
        const sessions = makeSessions();
        const service = new DemoService();
        const server = new qRPCServer<DemoService>(service);
        const tasks = new QrpcTaskRegistry();
        const hooks = {
            resolveCalls: [] as string[],
            beforeCalls: [] as Call<Identity>[],
            afterCalls: [] as Array<{ call: Call<Identity>; outcome: Outcome }>,
        };
        const policy = makePolicy(sessions, hooks);
        const taskPolicy = createTaskPolicy();
        const wss = new WebSocketServer({ noServer: true });
        const httpServer = http.createServer();
        httpServer.on('upgrade', (req, socket, head) => {
            if ((req.url || '').startsWith('/rpc')) {
                wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
            } else {
                socket.destroy();
            }
        });
        const wsServer = new QrpcWsServer(server, {
            wss,
            taskRegistry: tasks,
            policy,
            taskPolicy,
            policyMode: 'required',
            createContext: (_socket, req) => ({
                sessionId: new URL(req.url || '/', 'http://localhost').searchParams.get('session') ?? '',
            }),
        });
        await new Promise<void>(resolve => httpServer.listen(0, '127.0.0.1', () => resolve()));
        const port = (httpServer.address() as any).port;
        const baseUrl = `ws://127.0.0.1:${port}/rpc`;
        const channelAlice = new WebSocketChannel(`${baseUrl}?session=alice`, {
            WebSocket: WebSocket as any,
            binaryType: 'uint8array',
            heartbeatInterval: 0,
        });
        const channelBob = new WebSocketChannel(`${baseUrl}?session=bob`, {
            WebSocket: WebSocket as any,
            binaryType: 'uint8array',
            heartbeatInterval: 0,
        });
        const alice = new QrpcClientFactory(channelAlice, 'svc');
        const bob = new QrpcClientFactory(channelBob, 'svc');
        try {
            const aliceResult = await alice.call<any>('read', ['a'], { meta: { owner: 'mallory' } });
            assert.strictEqual(aliceResult.userId, 'alice', 'WS server identity');
            assert.strictEqual(aliceResult.metaOwner, 'mallory', 'WS meta remains a hint');

            const [a, b] = await Promise.all([
                alice.call<any>('read', ['a']),
                bob.call<any>('read', ['b']),
            ]);
            assert.strictEqual(a.userId, 'alice', 'WS concurrent alice');
            assert.strictEqual(b.userId, 'bob', 'WS concurrent bob');
            assert.strictEqual(service.calls.read, 3, 'WS reads executed');

            await assert.rejects(
                () => bob.call('write', ['x']),
                (e: any) => e instanceof QrpcError && e.code === QrpcErrorCode.FORBIDDEN,
                'WS denied call',
            );
            assert.strictEqual(service.calls.write ?? 0, 0, 'WS denied call not executed');

            await assert.rejects(
                () => bob.call('write', ['x'], { idempotencyKey: 'ws-denied-task' }),
                (e: any) => e instanceof QrpcError && e.code === QrpcErrorCode.FORBIDDEN,
                'WS denied task call',
            );
            assert.strictEqual(await tasks.getByIdempotencyKey('ws-denied-task'), undefined, 'denied call creates no task');

            // Denied notify: no RPC response, no business execution.
            await channelBob.notify('write', ['x'], 'svc');
            await waitFor(() => hooks.afterCalls.some(item => item.outcome.status === 'rejected'));
            assert.strictEqual(service.calls.write ?? 0, 0, 'WS denied notify not executed');

            // Allowed notify: business executes and afterCall observes it as notify.
            await channelAlice.notify('notifyOnly', ['ping'], 'svc');
            await waitFor(() => service.notifications.length === 1);
            assert.deepStrictEqual(service.notifications, ['ping'], 'WS notify delivered');
            assert.ok(
                hooks.afterCalls.some(item => item.call.kind === 'notify' && item.outcome.status === 'ok'),
                'notify afterCall observed',
            );

            // Revocation applies on the next request without reconnecting.
            sessions.get('alice')!.active = false;
            const callsBefore = service.calls.read;
            await assert.rejects(
                () => alice.call('read', ['revoked']),
                (e: any) => e instanceof QrpcError && e.code === QrpcErrorCode.UNAUTHORIZED,
                'revoked session rejected',
            );
            assert.strictEqual(service.calls.read, callsBefore, 'revoked session cannot read');
            const bobStillWorks = await bob.call<any>('read', ['still-ok']);
            assert.strictEqual(bobStillWorks.userId, 'bob', 'other session unaffected');
            assert.ok(hooks.resolveCalls.filter(t => t === 'websocket').length >= 7, 'resolveContext ran per WS message');
        } finally {
            channelAlice.close();
            channelBob.close();
            await new Promise<void>(resolve => wsServer.close(() => resolve()));
            wss.close();
            await new Promise<void>(resolve => httpServer.close(() => resolve()));
        }
    }

    // 14. Server rejects duplicate in-flight WebSocket request ids.
    {
        class SlowService {
            public calls = 0;
            async hold(ms: number) {
                this.calls++;
                await wait(ms);
                return 'ok';
            }
        }
        const service = new SlowService();
        const server = new qRPCServer<SlowService>(service);
        const wss = new WebSocketServer({ noServer: true });
        const httpServer = http.createServer();
        httpServer.on('upgrade', (req, socket, head) => {
            wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
        });
        const wsServer = new QrpcWsServer(server, { wss });
        await new Promise<void>(resolve => httpServer.listen(0, '127.0.0.1', () => resolve()));
        const port = (httpServer.address() as any).port;
        const socket = new WebSocket(`ws://127.0.0.1:${port}/rpc`);
        try {
            await new Promise<void>((resolve, reject) => {
                socket.once('open', () => resolve());
                socket.once('error', reject);
            });
            const messages: any[] = [];
            const received = new Promise<void>((resolve, reject) => {
                socket.on('message', (data: any) => {
                    void toUint8Array(data).then(bytes => {
                        messages.push(decodeFrame(bytes));
                        if (messages.length === 2) {
                            resolve();
                        }
                    });
                });
                setTimeout(() => reject(new Error('duplicate response timeout')), 3000);
            });
            const frame = await encodeFrame({
                v: 2,
                type: 'call',
                id: 'duplicate-id',
                service: 'svc',
                method: 'hold',
                args: [60],
            });
            socket.send(frame);
            await wait(10);
            socket.send(frame);
            await received;
            const duplicate = messages.find((m: any) => m.error?.code === QrpcErrorCode.DUPLICATE_REQUEST_ID);
            const success = messages.find((m: any) => m.type === 'result' && m.result === 'ok');
            assert.ok(duplicate, 'server rejects duplicate request id');
            assert.ok(success, 'original request still completes');
            assert.strictEqual(service.calls, 1, 'duplicate id does not execute business twice');
        } finally {
            socket.close();
            await new Promise<void>(resolve => wsServer.close(() => resolve()));
            wss.close();
            await new Promise<void>(resolve => httpServer.close(() => resolve()));
        }
    }

    console.log('all policy and trusted context tests passed');
};

main().catch(e => {
    console.error(e);
    process.exit(1);
});
