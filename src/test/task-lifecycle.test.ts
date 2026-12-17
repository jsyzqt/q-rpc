import assert from 'assert';
import express from 'express';
import http from 'http';
import { WebSocket, WebSocketServer } from 'ws';

import { qRPCServer, getRpcCallContext } from '../remote';
import { QrpcServiceRegistry } from '../registry';
import {
    InMemoryTaskStore,
    QrpcTaskCancelResult,
    QrpcTaskRecord,
    QrpcTaskRegistry,
    QrpcTaskService,
    QrpcTaskUnknownError,
    QRPC_TASK_SERVICE,
} from '../tasks';
import { QrpcError, QrpcErrorCode } from '../errors';
import { dispatchCall } from '../remote-channel/dispatch';
import { QrpcWsServer } from '../remote-channel/wsServer';
import { QrpcClientFactory } from '../local';
import { WebSocketChannel } from '../local-channel/websocket';
import { ServerPolicy, TaskAction, TaskPolicy, TaskRef } from '../policy';
import { rpcRequest } from '../interfaces';
import { encodeFrame, decodeFrame, toUint8Array } from '../utils/wsFrame';
import { QRPC_PROTOCOL_VERSION } from '../wsProtocol';

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

const waitFor = async (predicate: () => boolean | Promise<boolean>, timeoutMs = 1500): Promise<void> => {
    const deadline = Date.now() + timeoutMs;
    while (!(await predicate())) {
        if (Date.now() >= deadline) {
            throw new Error('Timed out waiting for condition.');
        }
        await wait(5);
    }
};

let requestCounter = 0;
const makeRequest = (method: string, args: any[] = [], additionID = 'svc', id?: string): rpcRequest => ({
    mjRPCClient: '2.0',
    method,
    args,
    additionID,
    id: id ?? `req-${++requestCounter}`,
});

type Identity = { tenantId: string; userId: string };
type Session = { userId: string; active: boolean };

const makeSessions = (): Map<string, Session> => new Map([
    ['alice', { userId: 'alice', active: true }],
]);

interface PolicyHooks {
    authCalls?: Array<{ action: TaskAction; task: TaskRef }>;
}

const makePolicy = (sessions: Map<string, Session>): ServerPolicy<Identity, any> => ({
    async resolveContext(input: any) {
        const token = String(input?.token ?? input?.connectionContext?.sessionId ?? '');
        const session = sessions.get(token);
        if (!session || !session.active) {
            throw new QrpcError({
                code: QrpcErrorCode.UNAUTHORIZED,
                message: 'Invalid session.',
                origin: 'remote',
            });
        }
        return { tenantId: 't1', userId: session.userId };
    },
    async beforeCall() {
        // Allow all methods in lifecycle tests.
    },
});

const makeTaskPolicy = (sessions: Map<string, Session>, hooks: PolicyHooks = {}): TaskPolicy<Identity> => ({
    getTaskScope: async ({ context }) => `${context.tenantId}:${context.userId}`,
    async authorizeTask(call, action, task) {
        hooks.authCalls?.push({ action, task: { ...task } });
        const session = sessions.get(call.context.userId);
        if (!session || !session.active) {
            throw new QrpcError({
                code: QrpcErrorCode.FORBIDDEN,
                message: 'Session revoked.',
                origin: 'remote',
            });
        }
    },
});

interface Control {
    id: string;
    started: Promise<void>;
    resolveStarted: () => void;
    finish: (outcome: 'success' | 'cancel' | 'unknown' | 'fail', value?: any) => void;
    abortEvents: number;
    aborted: boolean;
}

class ControlService {
    public calls = 0;
    public readonly controls = new Map<string, Control>();
    public readonly workCalls: Record<string, number> = {};

    register(id: string): Control {
        let startedResolve!: () => void;
        const started = new Promise<void>(resolve => { startedResolve = resolve; });
        const control: Control = {
            id,
            started,
            resolveStarted: startedResolve,
            finish: () => { throw new Error('Task control not started.'); },
            abortEvents: 0,
            aborted: false,
        };
        this.controls.set(id, control);
        return control;
    }

    async work(value: string) {
        this.workCalls[value] = (this.workCalls[value] ?? 0) + 1;
        await wait(2);
        return value;
    }

    async controlled(id: string) {
        this.calls++;
        const control = this.controls.get(id);
        if (!control) {
            throw new Error(`Unknown control '${id}'.`);
        }
        const signal = getRpcCallContext()?.signal;
        return new Promise<any>((resolve, reject) => {
            control.finish = (outcome, value) => {
                if (outcome === 'success') {
                    resolve(value ?? 'ok');
                } else if (outcome === 'cancel') {
                    reject(new QrpcError({
                        code: QrpcErrorCode.CANCELLED,
                        message: 'Stop confirmed.',
                        origin: 'remote',
                    }));
                } else if (outcome === 'unknown') {
                    reject(new QrpcTaskUnknownError('Device state could not be confirmed.'));
                } else {
                    reject(new Error('Execution failed.'));
                }
            };
            control.resolveStarted();
            if (signal) {
                const onAbort = () => {
                    control.abortEvents++;
                    control.aborted = true;
                };
                if (signal.aborted) {
                    onAbort();
                } else {
                    signal.addEventListener('abort', onAbort);
                }
            }
        });
    }
}

const createSetup = (
    service: any,
    sessions: Map<string, Session>,
    hooks: PolicyHooks = {},
    registryOptions: any = {},
) => {
    const server = new qRPCServer<any>(service);
    const tasks = new QrpcTaskRegistry(registryOptions);
    const taskServer = new qRPCServer<any>(new QrpcTaskService(tasks));
    const registry = new QrpcServiceRegistry()
        .register('svc', server)
        .register(QRPC_TASK_SERVICE, taskServer);
    const policy = makePolicy(sessions);
    const taskPolicy = makeTaskPolicy(sessions, hooks);
    const common = {
        transport: 'unit',
        policy,
        taskPolicy,
        policyMode: 'required' as const,
        taskRegistry: tasks,
    };
    const invokeBusiness = (
        token: string,
        method: string,
        args: any[] = [],
        extra: { idempotencyKey?: string; taskId?: string; id?: string; meta?: any } = {},
    ) => dispatchCall(registry, makeRequest(method, args, 'svc', extra.id), {
        ...common,
        policyInput: { token },
        idempotencyKey: extra.idempotencyKey,
        taskId: extra.taskId,
        meta: extra.meta,
    });
    const invokeTask = (
        token: string,
        method: string,
        args: any[] = [],
        extra: { idempotencyKey?: string; taskId?: string; id?: string; meta?: any } = {},
    ) => dispatchCall(registry, makeRequest(method, args, QRPC_TASK_SERVICE, extra.id), {
        ...common,
        policyInput: { token },
        idempotencyKey: extra.idempotencyKey,
        taskId: extra.taskId,
        meta: extra.meta,
    });
    return { registry, server, tasks, policy, taskPolicy, common, invokeBusiness, invokeTask };
};

const main = async () => {
    // 1. C01: independent result/idempotency retention and read-time expiry.
    {
        const sessions = makeSessions();
        let now = 1000;
        const clock = () => now;
        const service = new ControlService();
        const setup = createSetup(service, sessions, {}, {
            clock,
            resultRetentionMs: 100,
            idempotencyRetentionMs: 300,
        });
        assert.throws(
            () => new QrpcTaskRegistry({ resultRetentionMs: 100, idempotencyRetentionMs: 50 }),
            /idempotencyRetentionMs/,
            'idempotency retention shorter than result retention rejected',
        );

        const created = await setup.invokeBusiness(
            'alice', 'work', ['value-1'], { idempotencyKey: 'ttl-key' },
        );
        assert.strictEqual(created.isErr, false, 'task succeeds');
        const taskId = created.taskId!;
        assert.strictEqual(service.workCalls['value-1'], 1, 'business ran once');

        now = 1099;
        assert.strictEqual(
            (await setup.invokeTask('alice', 'get', [taskId])).remoteReturned.result,
            'value-1',
            'read before result expiry',
        );
        assert.strictEqual(
            (await setup.invokeTask('alice', 'getByIdempotencyKey', ['svc', 'work', 'ttl-key'])).remoteReturned.result,
            'value-1',
            'key read before result expiry',
        );
        assert.strictEqual(
            (await setup.invokeTask('alice', 'wait', [taskId, 10])).remoteReturned.result,
            'value-1',
            'wait before result expiry',
        );
        const replayBefore = await setup.invokeBusiness(
            'alice', 'work', ['value-1'], { idempotencyKey: 'ttl-key' },
        );
        assert.strictEqual(replayBefore.remoteReturned, 'value-1', 'replay before result expiry');
        assert.strictEqual(service.workCalls['value-1'], 1, 'replay did not execute');

        // Exact result expiry boundary: every read/replay path reports TASK_EXPIRED.
        now = 1100;
        for (const [label, response] of [
            ['get', await setup.invokeTask('alice', 'get', [taskId])],
            ['getByKey', await setup.invokeTask('alice', 'getByIdempotencyKey', ['svc', 'work', 'ttl-key'])],
            ['wait', await setup.invokeTask('alice', 'wait', [taskId, 10])],
            ['replay', await setup.invokeBusiness('alice', 'work', ['value-1'], { idempotencyKey: 'ttl-key' })],
        ] as Array<[string, any]>) {
            assert.strictEqual(response.error?.code, QrpcErrorCode.TASK_EXPIRED, `${label} returns TASK_EXPIRED`);
        }
        assert.strictEqual(service.workCalls['value-1'], 1, 'expired replay did not execute');

        // Cleanup at result expiry deletes the result body but keeps idempotency.
        const scopedStore = setup.tasks.scopedTaskStore!;
        await scopedStore.purgeExpired(now);
        const afterResultCleanup = await setup.tasks.getScoped('t1:alice', taskId);
        assert.strictEqual(afterResultCleanup?.result, undefined, 'result body deleted at result expiry');
        assert.ok(
            await scopedStore.findByIdempotency('t1:alice', 'svc', 'work', 'ttl-key'),
            'idempotency retained after result expiry',
        );
        const afterCleanupReplay = await setup.invokeBusiness(
            'alice', 'work', ['value-1'], { idempotencyKey: 'ttl-key' },
        );
        assert.strictEqual(afterCleanupReplay.error?.code, QrpcErrorCode.TASK_EXPIRED, 'still expired after cleanup');
        assert.strictEqual(service.workCalls['value-1'], 1, 'cleanup did not release dedup early');

        // Exact idempotency expiry boundary: dedup index released, new task allowed.
        now = 1300;
        await scopedStore.purgeExpired(now);
        assert.strictEqual(
            await scopedStore.findByIdempotency('t1:alice', 'svc', 'work', 'ttl-key'),
            undefined,
            'idempotency index released at idempotency expiry',
        );
        const afterIdemExpiry = await setup.invokeBusiness(
            'alice', 'work', ['value-1'], { idempotencyKey: 'ttl-key' },
        );
        assert.strictEqual(afterIdemExpiry.isErr, false, 'new task allowed after idempotency expiry');
        assert.notStrictEqual(afterIdemExpiry.taskId, taskId, 'new task id after dedup release');
        assert.strictEqual(service.workCalls['value-1'], 2, 'business executed again after dedup release');
        const oldTaskQuery = await setup.invokeTask('alice', 'get', [taskId]);
        assert.strictEqual(oldTaskQuery.error?.code, QrpcErrorCode.TASK_EXPIRED, 'old task tombstone still expired');

        // A new lifecycle reusing the key must keep its dedup index even after
        // the old tombstone goes through purge/cleanup.
        const replayAfterNewLifecycle = await setup.invokeBusiness(
            'alice', 'work', ['value-1'], { idempotencyKey: 'ttl-key' },
        );
        assert.strictEqual(replayAfterNewLifecycle.isErr, false, 'new lifecycle replay succeeds');
        assert.strictEqual(replayAfterNewLifecycle.taskId, afterIdemExpiry.taskId, 'new lifecycle replay reuses task id');
        assert.strictEqual(service.workCalls['value-1'], 2, 'new lifecycle replay does not execute again');
        assert.ok(
            await scopedStore.findByIdempotency('t1:alice', 'svc', 'work', 'ttl-key'),
            'new lifecycle idempotency index survives old tombstone cleanup',
        );

        // Third lifecycle after the second idempotency retention expires.
        now = 1600;
        await scopedStore.purgeExpired(now);
        const thirdLifecycle = await setup.invokeBusiness(
            'alice', 'work', ['value-1'], { idempotencyKey: 'ttl-key' },
        );
        assert.strictEqual(thirdLifecycle.isErr, false, 'third lifecycle allowed');
        assert.notStrictEqual(thirdLifecycle.taskId, afterIdemExpiry.taskId, 'third lifecycle gets new task id');
        assert.strictEqual(service.workCalls['value-1'], 3, 'third lifecycle executes once');
        const thirdReplay = await setup.invokeBusiness(
            'alice', 'work', ['value-1'], { idempotencyKey: 'ttl-key' },
        );
        assert.strictEqual(thirdReplay.taskId, thirdLifecycle.taskId, 'third lifecycle replay reuses task id');
        assert.strictEqual(service.workCalls['value-1'], 3, 'third lifecycle replay does not execute');
    }

    // 2. C02: cancellation enters cancelling, duplicate cancels are idempotent,
    // and final cancelled is only reached after executor confirmation.
    {
        const sessions = makeSessions();
        const service = new ControlService();
        const control = service.register('c02');
        const setup = createSetup(service, sessions);
        const creating = setup.invokeBusiness(
            'alice', 'controlled', ['c02'], { idempotencyKey: 'cancel-confirm', id: 'c02-call' },
        );
        await control.started;
        await waitFor(async () => {
            const record = await setup.tasks.getByIdempotencyKeyScoped('t1:alice', 'svc', 'controlled', 'cancel-confirm');
            return record?.status === 'running';
        });
        const record = await setup.tasks.getByIdempotencyKeyScoped('t1:alice', 'svc', 'controlled', 'cancel-confirm');
        const taskId = record!.taskId;

        const first = await setup.invokeTask('alice', 'requestCancel', [taskId]);
        assert.strictEqual(first.isErr, false, 'cancel request succeeds');
        const firstResult: QrpcTaskCancelResult = first.remoteReturned;
        assert.deepStrictEqual(firstResult, { accepted: true, taskId, status: 'cancelling' }, 'first cancel enters cancelling');
        assert.strictEqual(control.abortEvents, 1, 'abort signal fired once');

        const afterFirst = await setup.tasks.getScoped('t1:alice', taskId);
        assert.strictEqual(afterFirst?.status, 'cancelling', 'stored status cancelling');

        const second = await setup.invokeTask('alice', 'requestCancel', [taskId]);
        assert.deepStrictEqual(second.remoteReturned, { accepted: true, taskId, status: 'cancelling' }, 'duplicate cancel returns cancelling');
        const afterSecond = await setup.tasks.getScoped('t1:alice', taskId);
        assert.strictEqual(afterSecond?.version, afterFirst?.version, 'duplicate cancel does not update state again');
        assert.strictEqual(control.abortEvents, 1, 'duplicate cancel sends no second stop request');

        const runningView = await setup.invokeTask('alice', 'get', [taskId]);
        assert.strictEqual(runningView.remoteReturned.status, 'cancelling', 'query observes cancelling');
        assert.strictEqual(runningView.remoteReturned.result, undefined, 'cancelling exposes no result');

        control.finish('cancel');
        const createResponse = await creating;
        assert.strictEqual(createResponse.isErr, true, 'cancelled execution errors');
        assert.strictEqual(createResponse.error?.code, QrpcErrorCode.CANCELLED, 'cancelled error code');

        await waitFor(async () => {
            const current = await setup.tasks.getScoped('t1:alice', taskId);
            return current?.status === 'cancelled';
        });
        const cancelledView = await setup.invokeTask('alice', 'get', [taskId]);
        assert.strictEqual(cancelledView.remoteReturned.status, 'cancelled', 'confirmed cancelled status');
        const lateCancel = await setup.invokeTask('alice', 'requestCancel', [taskId]);
        assert.deepStrictEqual(
            lateCancel.remoteReturned,
            { accepted: false, taskId, status: 'cancelled' },
            'late cancel does not overwrite final state',
        );
    }

    // 3. C03a: cancel racing with success preserves the real success.
    {
        const sessions = makeSessions();
        const service = new ControlService();
        const control = service.register('race');
        const setup = createSetup(service, sessions);
        const creating = setup.invokeBusiness(
            'alice', 'controlled', ['race'], { idempotencyKey: 'race-key', id: 'race-call' },
        );
        await control.started;
        await waitFor(async () => {
            const record = await setup.tasks.getByIdempotencyKeyScoped('t1:alice', 'svc', 'controlled', 'race-key');
            return record?.status === 'running';
        });
        const taskId = (await setup.tasks.getByIdempotencyKeyScoped(
            't1:alice', 'svc', 'controlled', 'race-key',
        ))!.taskId;
        const cancelResult = await setup.invokeTask('alice', 'requestCancel', [taskId]);
        assert.strictEqual(cancelResult.remoteReturned.status, 'cancelling', 'cancel accepted while running');

        control.finish('success', 'real-success');
        const createResponse = await creating;
        assert.strictEqual(createResponse.isErr, false, 'real success preserved');
        assert.strictEqual(createResponse.remoteReturned, 'real-success', 'success result delivered');
        const finalRecord = await setup.tasks.getScoped('t1:alice', taskId);
        assert.strictEqual(finalRecord?.status, 'succeeded', 'final status succeeded, not cancelled');
        assert.strictEqual(finalRecord?.result, 'real-success', 'success result stored');
        const lateCancel = await setup.invokeTask('alice', 'requestCancel', [taskId]);
        assert.strictEqual(lateCancel.remoteReturned.accepted, false, 'late cancel rejected');
        assert.strictEqual(lateCancel.remoteReturned.status, 'succeeded', 'late cancel returns succeeded');
        assert.strictEqual((await setup.tasks.getScoped('t1:alice', taskId))?.result, 'real-success', 'late cancel cannot overwrite success');
    }

    // 4. C03b: unknown outcome freezes retries and retains the operation record.
    {
        const sessions = makeSessions();
        let now = 5000;
        const clock = () => now;
        const service = new ControlService();
        const control = service.register('unknown');
        const setup = createSetup(service, sessions, {}, {
            clock,
            resultRetentionMs: 50,
            idempotencyRetentionMs: 100,
        });
        const creating = setup.invokeBusiness(
            'alice', 'controlled', ['unknown'], { idempotencyKey: 'unknown-key', id: 'unknown-call' },
        );
        await control.started;
        await waitFor(async () => {
            const record = await setup.tasks.getByIdempotencyKeyScoped('t1:alice', 'svc', 'controlled', 'unknown-key');
            return record?.status === 'running';
        });
        const taskId = (await setup.tasks.getByIdempotencyKeyScoped(
            't1:alice', 'svc', 'controlled', 'unknown-key',
        ))!.taskId;
        await setup.invokeTask('alice', 'requestCancel', [taskId]);
        control.finish('unknown');
        const createResponse = await creating;
        assert.strictEqual(createResponse.isErr, true, 'unknown execution errors');
        assert.strictEqual(createResponse.error?.code, QrpcErrorCode.TASK_STATE_UNKNOWN, 'unknown error code');

        const unknownRecord = await setup.tasks.getScoped('t1:alice', taskId);
        assert.strictEqual(unknownRecord?.status, 'unknown', 'task stored unknown');
        assert.strictEqual(unknownRecord?.resultExpiresAt, undefined, 'unknown has no result TTL');
        assert.strictEqual(unknownRecord?.idempotencyExpiresAt, undefined, 'unknown keeps idempotency protection');
        assert.strictEqual(unknownRecord?.resourceId, undefined, 'no resource id configured');

        now = 100000;
        await setup.tasks.scopedTaskStore!.purgeExpired(now);
        const stillUnknown = await setup.invokeTask('alice', 'get', [taskId]);
        assert.strictEqual(stillUnknown.remoteReturned.status, 'unknown', 'unknown survives ordinary TTL cleanup');

        const callsBeforeReplay = service.calls;
        const replayUnknown = await setup.invokeBusiness(
            'alice', 'controlled', ['unknown'], { idempotencyKey: 'unknown-key' },
        );
        assert.strictEqual(replayUnknown.error?.code, QrpcErrorCode.TASK_STATE_UNKNOWN, 'replay unknown is frozen');
        assert.strictEqual(service.calls, callsBeforeReplay, 'unknown replay does not re-execute');

        await setup.tasks.resolveUnknownScoped('t1:alice', taskId, {
            status: 'succeeded',
            result: 'reconciled-result',
        });
        const reconciled = await setup.invokeBusiness(
            'alice', 'controlled', ['unknown'], { idempotencyKey: 'unknown-key' },
        );
        assert.strictEqual(reconciled.isErr, false, 'reconciled task replays successfully');
        assert.strictEqual(reconciled.remoteReturned, 'reconciled-result', 'reconciled result returned');
        assert.strictEqual(service.calls, callsBeforeReplay, 'reconciled replay does not execute business');
        const reconciledRecord = await setup.tasks.getScoped('t1:alice', taskId);
        assert.ok(reconciledRecord?.resultExpiresAt !== undefined, 'reconciled terminal task gets retention timers');
        assert.ok(reconciledRecord?.idempotencyExpiresAt !== undefined, 'reconciled task gets idempotency timer');
    }

    // 5. Execution timeout asks cooperative stop but retains the pending state
    // until the executor reports a real outcome.
    {
        const sessions = makeSessions();
        const service = new ControlService();
        const control = service.register('timeout');
        const setup = createSetup(service, sessions, {}, { executionTimeoutMs: 20 });
        const creating = setup.invokeBusiness(
            'alice', 'controlled', ['timeout'], { idempotencyKey: 'timeout-key', id: 'timeout-call' },
        );
        await control.started;
        await waitFor(async () => {
            const record = await setup.tasks.getByIdempotencyKeyScoped('t1:alice', 'svc', 'controlled', 'timeout-key');
            return record?.status === 'running';
        });
        const taskId = (await setup.tasks.getByIdempotencyKeyScoped(
            't1:alice', 'svc', 'controlled', 'timeout-key',
        ))!.taskId;
        await waitFor(() => control.aborted);
        const pending = await setup.tasks.getScoped('t1:alice', taskId);
        assert.strictEqual(pending?.status, 'running', 'timeout keeps pending state, not cancelled');
        assert.strictEqual(control.abortEvents, 1, 'timeout requested stop once');
        control.finish('success', 'completed-later');
        const result = await creating;
        assert.strictEqual(result.remoteReturned, 'completed-later', 'late real success preserved');
        assert.strictEqual((await setup.tasks.getScoped('t1:alice', taskId))?.status, 'succeeded', 'task finalizes succeeded');
    }

    // 6. C03c: WebSocket disconnect ends the caller wait but does not cancel
    // the already-started task.
    {
        const sessions = makeSessions();
        const service = new ControlService();
        const control = service.register('disconnect');
        const server = new qRPCServer<any>(service);
        const tasks = new QrpcTaskRegistry();
        const registry = new QrpcServiceRegistry()
            .register('svc', server)
            .register(QRPC_TASK_SERVICE, new qRPCServer<any>(new QrpcTaskService(tasks)));
        const policy = makePolicy(sessions);
        const taskPolicy = makeTaskPolicy(sessions);
        const wss = new WebSocketServer({ noServer: true });
        const httpServer = http.createServer();
        httpServer.on('upgrade', (req, socket, head) => {
            if ((req.url || '').startsWith('/rpc')) {
                wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
            } else {
                socket.destroy();
            }
        });
        const wsServer = new QrpcWsServer(registry, {
            wss,
            taskRegistry: tasks,
            policy,
            taskPolicy,
            policyMode: 'required',
            createContext: () => ({ sessionId: 'alice' }),
        });
        await new Promise<void>(resolve => httpServer.listen(0, '127.0.0.1', () => resolve()));
        const port = (httpServer.address() as any).port;
        const channel = new WebSocketChannel(`ws://127.0.0.1:${port}/rpc`, {
            WebSocket: WebSocket as any,
            binaryType: 'uint8array',
            heartbeatInterval: 0,
        });
        const client = new QrpcClientFactory(channel, 'svc');
        try {
            const pendingCall = client.call('controlled', ['disconnect'], {
                idempotencyKey: 'disconnect-key',
            }).then(
                () => ({ state: 'resolved' as const }),
                (error: any) => ({ state: 'rejected' as const, error }),
            );
            await control.started;
            await waitFor(async () => {
                const record = await tasks.getByIdempotencyKeyScoped('t1:alice', 'svc', 'controlled', 'disconnect-key');
                return record?.status === 'running';
            });
            channel.close();
            await pendingCall;
            await wait(30);
            const afterDisconnect = await tasks.getByIdempotencyKeyScoped(
                't1:alice', 'svc', 'controlled', 'disconnect-key',
            );
            assert.strictEqual(afterDisconnect?.status, 'running', 'disconnect does not cancel running task');
            control.finish('success', 'disconnect-result');
            await waitFor(async () => {
                const record = await tasks.getByIdempotencyKeyScoped('t1:alice', 'svc', 'controlled', 'disconnect-key');
                return record?.status === 'succeeded';
            });
            const finalRecord = await tasks.getByIdempotencyKeyScoped(
                't1:alice', 'svc', 'controlled', 'disconnect-key',
            );
            assert.strictEqual(finalRecord?.result, 'disconnect-result', 'task result preserved after disconnect');
        } finally {
            channel.close();
            await new Promise<void>(resolve => wsServer.close(() => resolve()));
            wss.close();
            await new Promise<void>(resolve => httpServer.close(() => resolve()));
        }
    }

    // 7. WebSocket cancel protocol: negotiated clients get cancelling then final;
    // legacy clients without capability get running instead of cancelling.
    {
        class RawCancelService {
            public aborts = 0;
            public started = false;
            private finishFn?: (outcome: 'cancelled' | 'success') => void;

            async slow() {
                this.started = true;
                const signal = getRpcCallContext()?.signal;
                return new Promise<string>((resolve, reject) => {
                    this.finishFn = outcome => {
                        if (outcome === 'success') {
                            resolve('ok');
                        } else {
                            reject(new QrpcError({
                                code: QrpcErrorCode.CANCELLED,
                                message: 'cancelled',
                                origin: 'remote',
                            }));
                        }
                    };
                    signal?.addEventListener('abort', () => {
                        this.aborts++;
                    });
                });
            }

            finish(outcome: 'cancelled' | 'success') {
                this.finishFn?.(outcome);
            }
        }
        const service = new RawCancelService();
        const wss = new WebSocketServer({ noServer: true });
        const httpServer = http.createServer();
        httpServer.on('upgrade', (req, socket, head) => {
            wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
        });
        const wsServer = new QrpcWsServer(new qRPCServer<any>(service), { wss });
        await new Promise<void>(resolve => httpServer.listen(0, '127.0.0.1', () => resolve()));
        const port = (httpServer.address() as any).port;
        const openRaw = async (): Promise<{ socket: WebSocket; frames: any[]; send: (m: any) => Promise<void>; next: (pred: (m: any) => boolean) => Promise<any> }> => {
            const socket = new WebSocket(`ws://127.0.0.1:${port}/rpc`);
            await new Promise<void>((resolve, reject) => {
                socket.once('open', () => resolve());
                socket.once('error', reject);
            });
            const frames: any[] = [];
            const waiters: Array<{ pred: (m: any) => boolean; resolve: (m: any) => void }> = [];
            socket.on('message', (data: any) => {
                void toUint8Array(data).then(bytes => {
                    const message = decodeFrame(bytes);
                    frames.push(message);
                    for (let i = waiters.length - 1; i >= 0; i--) {
                        if (waiters[i].pred(message)) {
                            const waiter = waiters[i];
                            waiters.splice(i, 1);
                            waiter.resolve(message);
                        }
                    }
                });
            });
            const next = (pred: (m: any) => boolean): Promise<any> => {
                const existing = frames.find(pred);
                if (existing) {
                    return Promise.resolve(existing);
                }
                return new Promise<any>((resolve, reject) => {
                    const timer = setTimeout(() => reject(new Error('frame wait timeout')), 2000);
                    waiters.push({
                        pred,
                        resolve: (message: any) => {
                            clearTimeout(timer);
                            resolve(message);
                        },
                    });
                });
            };
            const send = async (message: any) => {
                socket.send(await encodeFrame(message));
            };
            return { socket, frames, send, next };
        };

        const sockets: WebSocket[] = [];
        try {
            // Negotiated client: cancelling then final cancelled.
            const negotiated = await openRaw();
            sockets.push(negotiated.socket);
            await negotiated.send({
                v: QRPC_PROTOCOL_VERSION,
                type: 'call',
                id: 'ws-cancel-new',
                service: 'svc',
                method: 'slow',
                args: [],
                capabilities: ['cancel-cancelling'],
            });
            await waitFor(() => service.started);
            await negotiated.send({ v: QRPC_PROTOCOL_VERSION, type: 'cancel', id: 'ws-cancel-new' });
            const firstAck = await negotiated.next(m => m.type === 'cancel-ack' && m.id === 'ws-cancel-new');
            assert.strictEqual(firstAck.status, 'cancelling', 'negotiated client sees cancelling first');
            assert.strictEqual(service.aborts, 1, 'abort requested once');
            await negotiated.send({ v: QRPC_PROTOCOL_VERSION, type: 'cancel', id: 'ws-cancel-new' });
            const duplicateAck = await negotiated.next(m => m.type === 'cancel-ack' && m.id === 'ws-cancel-new' && m !== firstAck);
            assert.ok(
                duplicateAck.status === 'cancelling' || duplicateAck.status === 'cancelled',
                'duplicate cancel returns existing state',
            );
            assert.strictEqual(service.aborts, 1, 'duplicate WS cancel does not abort again');
            service.started = false;
            service.finish('cancelled');
            const finalAck = await negotiated.next(
                m => m.type === 'cancel-ack' && m.id === 'ws-cancel-new' && m.status === 'cancelled',
            );
            assert.strictEqual(finalAck.status, 'cancelled', 'final cancel-ack after confirmation');

            // Legacy client without capability: running downgrade, no cancelling.
            const legacy = await openRaw();
            sockets.push(legacy.socket);
            await legacy.send({
                v: QRPC_PROTOCOL_VERSION,
                type: 'call',
                id: 'ws-cancel-old',
                service: 'svc',
                method: 'slow',
                args: [],
            });
            await waitFor(() => service.started);
            await legacy.send({ v: QRPC_PROTOCOL_VERSION, type: 'cancel', id: 'ws-cancel-old' });
            const legacyAck = await legacy.next(m => m.type === 'cancel-ack' && m.id === 'ws-cancel-old');
            assert.strictEqual(legacyAck.status, 'running', 'legacy client receives running downgrade');
            service.finish('success');
            const legacyResult = await legacy.next(m => m.type === 'result' && m.id === 'ws-cancel-old');
            assert.strictEqual(legacyResult.result, 'ok', 'legacy client still receives final result');
        } finally {
            for (const socket of sockets) {
                socket.close();
            }
            await new Promise<void>(resolve => wsServer.close(() => resolve()));
            wss.close();
            await new Promise<void>(resolve => httpServer.close(() => resolve()));
        }
    }

    // 8. Legacy unscoped tasks also honor split retention options.
    {
        let now = 1000;
        const service = new ControlService();
        const server = new qRPCServer<any>(service);
        const tasks = new QrpcTaskRegistry({
            clock: () => now,
            resultRetentionMs: 100,
            idempotencyRetentionMs: 300,
        });
        const registry = new QrpcServiceRegistry()
            .register('svc', server)
            .register(QRPC_TASK_SERVICE, new qRPCServer<any>(new QrpcTaskService(tasks)));
        const call = (method: string, args: any[], additionID = 'svc', extra: any = {}) => dispatchCall(
            registry,
            makeRequest(method, args, additionID),
            { taskRegistry: tasks, ...extra },
        );
        const created = await call('work', ['legacy'], 'svc', { idempotencyKey: 'legacy-ttl' });
        assert.strictEqual(created.isErr, false, 'legacy task succeeds');
        assert.strictEqual(service.workCalls.legacy, 1, 'legacy task executed once');
        now = 1100;
        const expiredReplay = await call('work', ['legacy'], 'svc', { idempotencyKey: 'legacy-ttl' });
        assert.strictEqual(expiredReplay.error?.code, QrpcErrorCode.TASK_EXPIRED, 'legacy replay expired at result TTL');
        assert.strictEqual(service.workCalls.legacy, 1, 'legacy expired replay did not execute');
        const expiredGet = await call('get', [created.taskId], QRPC_TASK_SERVICE);
        assert.strictEqual(expiredGet.error?.code, QrpcErrorCode.TASK_EXPIRED, 'legacy task get returns TASK_EXPIRED');
        now = 1300;
        const newAfterIdem = await call('work', ['legacy'], 'svc', { idempotencyKey: 'legacy-ttl' });
        assert.strictEqual(newAfterIdem.isErr, false, 'legacy new task after idempotency expiry');
        assert.strictEqual(service.workCalls.legacy, 2, 'legacy business ran again after dedup release');
        const legacyReplayAfterNew = await call('work', ['legacy'], 'svc', { idempotencyKey: 'legacy-ttl' });
        assert.strictEqual(legacyReplayAfterNew.taskId, newAfterIdem.taskId, 'legacy replay reuses new task id');
        assert.strictEqual(service.workCalls.legacy, 2, 'legacy replay does not execute again');
        now = 1600;
        const legacyThird = await call('work', ['legacy'], 'svc', { idempotencyKey: 'legacy-ttl' });
        assert.strictEqual(legacyThird.isErr, false, 'legacy third lifecycle allowed');
        assert.notStrictEqual(legacyThird.taskId, newAfterIdem.taskId, 'legacy third lifecycle gets new task id');
        assert.strictEqual(service.workCalls.legacy, 3, 'legacy third lifecycle executes once');
        const legacyThirdReplay = await call('work', ['legacy'], 'svc', { idempotencyKey: 'legacy-ttl' });
        assert.strictEqual(legacyThirdReplay.taskId, legacyThird.taskId, 'legacy third replay reuses task id');
        assert.strictEqual(service.workCalls.legacy, 3, 'legacy third replay does not execute');
    }

    // 9. Explicitly deleting an old legacy task must not remove the index owned
    // by a newer task that reused the same idempotency key.
    {
        let now = 0;
        const service = new ControlService();
        const server = new qRPCServer<any>(service);
        const store = new InMemoryTaskStore(() => now);
        const tasks = new QrpcTaskRegistry({
            store,
            clock: () => now,
            taskTtlMs: 10,
            defaultWaitTimeoutMs: 10,
            pollIntervalMs: 1,
        });
        const invoke = (id: string) => dispatchCall(server, makeRequest('work', ['delete-value'], 'svc', id), {
            taskRegistry: tasks,
            idempotencyKey: 'delete-key',
        });
        const a = await invoke('delete-a');
        assert.strictEqual(a.isErr, false, 'legacy A succeeds');
        assert.strictEqual(service.workCalls['delete-value'], 1, 'legacy A executed once');
        now = 11;
        const b = await invoke('delete-b');
        assert.strictEqual(b.isErr, false, 'legacy B succeeds after A expiry');
        assert.notStrictEqual(b.taskId, a.taskId, 'legacy B gets a new task id');
        assert.strictEqual(service.workCalls['delete-value'], 2, 'legacy B executed once');

        store.delete(a.taskId!);
        now = 12;
        const replay = await invoke('delete-replay');
        assert.strictEqual(replay.isErr, false, 'legacy replay after explicit old delete succeeds');
        assert.strictEqual(replay.taskId, b.taskId, 'explicit old delete does not remove B index');
        assert.strictEqual(service.workCalls['delete-value'], 2, 'explicit old delete does not duplicate execution');

        store.delete(a.taskId!);
        const replayAgain = await invoke('delete-replay-2');
        assert.strictEqual(replayAgain.taskId, b.taskId, 'repeated old delete has no side effect');
        assert.strictEqual(service.workCalls['delete-value'], 2, 'repeated old delete does not duplicate execution');

        store.delete(b.taskId!);
        const c = await invoke('delete-c');
        assert.strictEqual(c.isErr, false, 'delete of current task releases its own index');
        assert.notStrictEqual(c.taskId, b.taskId, 'current delete allows a new lifecycle');
        assert.strictEqual(service.workCalls['delete-value'], 3, 'new lifecycle executes once');
    }

    // 10. Repeated multi-lifecycle reuse: 50 cycles x 10 concurrent identical
    // requests in both scoped and legacy modes.
    {
        const sessions = makeSessions();
        let now = 10000;
        const service = new ControlService();
        const setup = createSetup(service, sessions, {}, {
            clock: () => now,
            resultRetentionMs: 5,
            idempotencyRetentionMs: 10,
            pollIntervalMs: 1,
            defaultWaitTimeoutMs: 100,
        });
        let lastTaskId: string | undefined;
        for (let cycle = 1; cycle <= 50; cycle++) {
            if (cycle > 1) {
                now += 20;
            }
            const responses = await Promise.all(
                Array.from({ length: 10 }, (_, index) => setup.invokeBusiness(
                    'alice',
                    'work',
                    ['scoped-cycle'],
                    { idempotencyKey: 'scoped-cycle-key', id: `scoped-${cycle}-${index}` },
                )),
            );
            assert.ok(responses.every(r => r.isErr === false), `scoped cycle ${cycle} all succeed`);
            assert.ok(responses.every(r => r.remoteReturned === 'scoped-cycle'), `scoped cycle ${cycle} result`);
            const ids = new Set(responses.map(r => r.taskId));
            assert.strictEqual(ids.size, 1, `scoped cycle ${cycle} one task id`);
            const taskId = responses[0].taskId!;
            if (lastTaskId !== undefined) {
                assert.notStrictEqual(taskId, lastTaskId, `scoped cycle ${cycle} starts new lifecycle`);
            }
            lastTaskId = taskId;
            assert.strictEqual(service.workCalls['scoped-cycle'], cycle, `scoped cycle ${cycle} executed once`);
            const replay = await setup.invokeBusiness(
                'alice', 'work', ['scoped-cycle'], { idempotencyKey: 'scoped-cycle-key' },
            );
            assert.strictEqual(replay.taskId, taskId, `scoped cycle ${cycle} replay same task`);
            assert.strictEqual(service.workCalls['scoped-cycle'], cycle, `scoped cycle ${cycle} replay no execute`);
        }
    }
    {
        let now = 20000;
        const service = new ControlService();
        const server = new qRPCServer<any>(service);
        const tasks = new QrpcTaskRegistry({
            clock: () => now,
            resultRetentionMs: 5,
            idempotencyRetentionMs: 10,
            pollIntervalMs: 1,
            defaultWaitTimeoutMs: 100,
        });
        const invoke = (id: string) => dispatchCall(server, makeRequest('work', ['legacy-cycle'], 'svc', id), {
            taskRegistry: tasks,
            idempotencyKey: 'legacy-cycle-key',
        });
        let lastTaskId: string | undefined;
        for (let cycle = 1; cycle <= 50; cycle++) {
            if (cycle > 1) {
                now += 20;
            }
            const responses = await Promise.all(
                Array.from({ length: 10 }, (_, index) => invoke(`legacy-${cycle}-${index}`)),
            );
            assert.ok(responses.every(r => r.isErr === false), `legacy cycle ${cycle} all succeed`);
            assert.ok(responses.every(r => r.remoteReturned === 'legacy-cycle'), `legacy cycle ${cycle} result`);
            const ids = new Set(responses.map(r => r.taskId));
            assert.strictEqual(ids.size, 1, `legacy cycle ${cycle} one task id`);
            const taskId = responses[0].taskId!;
            if (lastTaskId !== undefined) {
                assert.notStrictEqual(taskId, lastTaskId, `legacy cycle ${cycle} starts new lifecycle`);
            }
            lastTaskId = taskId;
            assert.strictEqual(service.workCalls['legacy-cycle'], cycle, `legacy cycle ${cycle} executed once`);
            const replay = await invoke(`legacy-replay-${cycle}`);
            assert.strictEqual(replay.taskId, taskId, `legacy cycle ${cycle} replay same task`);
            assert.strictEqual(service.workCalls['legacy-cycle'], cycle, `legacy cycle ${cycle} replay no execute`);
        }
    }

    console.log('all task lifecycle tests passed');
};

main().catch(e => {
    console.error(e);
    process.exit(1);
});
