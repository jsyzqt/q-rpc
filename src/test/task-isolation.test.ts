import assert from 'assert';

import { qRPCServer } from '../remote';
import { QrpcServiceRegistry } from '../registry';
import {
    InMemoryTaskStore,
    QrpcTaskDigest,
    QrpcTaskRecord,
    QrpcTaskRegistry,
    QrpcTaskService,
    QRPC_TASK_SERVICE,
} from '../tasks';
import { QrpcError, QrpcErrorCode } from '../errors';
import { dispatchCall } from '../remote-channel/dispatch';
import {
    ServerPolicy,
    TaskAction,
    TaskPolicy,
    TaskRef,
} from '../policy';
import { rpcRequest } from '../interfaces';
import { computeTaskDigest } from '../utils/taskDigest';

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

const waitFor = async (predicate: () => boolean | Promise<boolean>, timeoutMs = 1000): Promise<void> => {
    const deadline = Date.now() + timeoutMs;
    while (!(await predicate())) {
        if (Date.now() >= deadline) {
            throw new Error('Timed out waiting for condition.');
        }
        await wait(5);
    }
};

let requestCounter = 0;

const makeRequest = (
    method: string,
    args: any[] = [],
    additionID = 'svc',
    id?: string,
): rpcRequest => ({
    mjRPCClient: '2.0',
    method,
    args,
    additionID,
    id: id ?? `req-${++requestCounter}`,
});

type Identity = { tenantId: string; userId: string; role: string };
type Session = { userId: string; active: boolean; role: string };

const makeSessions = (): Map<string, Session> => new Map([
    ['alice', { userId: 'alice', active: true, role: 'engineer' }],
    ['bob', { userId: 'bob', active: true, role: 'engineer' }],
]);

interface PolicyHooks {
    beforeCalls?: any[];
    authCalls?: Array<{ action: TaskAction; task: TaskRef; userId: string }>;
    getTaskResourceId?: (call: any) => Promise<string | undefined> | string | undefined;
    denyAuth?: (call: any, action: TaskAction, task: TaskRef) => Promise<boolean> | boolean;
}

const makePolicy = (
    sessions: Map<string, Session>,
    hooks: PolicyHooks = {},
): ServerPolicy<Identity, any> => ({
    async resolveContext(input: any) {
        const session = sessions.get(String(input?.token ?? ''));
        if (!session || !session.active) {
            throw new QrpcError({
                code: QrpcErrorCode.UNAUTHORIZED,
                message: 'Invalid session.',
                origin: 'remote',
            });
        }
        return {
            tenantId: 't1',
            userId: session.userId,
            role: session.role,
        };
    },
    async beforeCall(call) {
        hooks.beforeCalls?.push(call);
        if (call.meta?.deny === true) {
            throw new QrpcError({
                code: QrpcErrorCode.FORBIDDEN,
                message: 'Denied by policy.',
                origin: 'remote',
            });
        }
    },
});

const makeTaskPolicy = (
    sessions: Map<string, Session>,
    hooks: PolicyHooks = {},
): TaskPolicy<Identity> => ({
    getTaskScope: async ({ context }) => `${context.tenantId}:${context.userId}`,
    getTaskResourceId: hooks.getTaskResourceId
        ? (call) => hooks.getTaskResourceId!(call)
        : undefined,
    async authorizeTask(call, action, task) {
        hooks.authCalls?.push({ action, task: { ...task }, userId: call.context.userId });
        if (hooks.denyAuth && await hooks.denyAuth(call, action, task)) {
            throw new QrpcError({
                code: QrpcErrorCode.FORBIDDEN,
                message: 'Task operation denied.',
                origin: 'remote',
                data: { secret: 'must-not-leak' },
            });
        }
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

class DeviceService {
    public calls: Record<string, number> = {};
    public counter = 0;
    public gate?: Promise<void>;

    private record(method: string): void {
        this.calls[method] = (this.calls[method] ?? 0) + 1;
    }

    async work(value: any) {
        this.record('work');
        await wait(5);
        return { method: 'work', value };
    }

    async other(value: any) {
        this.record('other');
        await wait(5);
        return { method: 'other', value };
    }

    async increment() {
        this.record('increment');
        await wait(5);
        return ++this.counter;
    }

    async binary(buf: any) {
        this.record('binary');
        return typeof buf?.length === 'number' ? buf.length : -1;
    }

    async deferred() {
        this.record('deferred');
        await this.gate;
        return 'deferred-done';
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
    const policy = makePolicy(sessions, hooks);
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
        extra: {
            idempotencyKey?: string;
            taskId?: string;
            meta?: Record<string, any>;
            id?: string;
        } = {},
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
        extra: {
            idempotencyKey?: string;
            taskId?: string;
            meta?: Record<string, any>;
            id?: string;
        } = {},
    ) => dispatchCall(registry, makeRequest(method, args, QRPC_TASK_SERVICE, extra.id), {
        ...common,
        policyInput: { token },
        idempotencyKey: extra.idempotencyKey,
        taskId: extra.taskId,
        meta: extra.meta,
    });
    return { registry, server, tasks, policy, taskPolicy, common, invokeBusiness, invokeTask };
};

const recordOf = (
    taskId: string,
    service = 'svc',
    method = 'work',
    overrides: Partial<QrpcTaskRecord> = {},
): QrpcTaskRecord => ({
    taskId,
    service,
    method,
    idempotencyKey: 'key',
    status: 'queued',
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
});

const main = async () => {
    // 1. Digest canonicalization vectors and scoped store contract.
    {
        const d1 = await computeTaskDigest({ b: 2, a: 1, nested: { y: true, x: false } });
        const d2 = await computeTaskDigest({ nested: { x: false, y: true }, a: 1, b: 2 });
        assert.deepStrictEqual(d1, d2, 'object key order does not affect digest');
        assert.strictEqual(d1.version, 1, 'digest version present');
        assert.notDeepStrictEqual(
            await computeTaskDigest([1, 2]),
            await computeTaskDigest([2, 1]),
            'array order matters',
        );
        assert.notDeepStrictEqual(
            await computeTaskDigest({ a: undefined }),
            await computeTaskDigest({}),
            'missing key differs from undefined value',
        );
        assert.notDeepStrictEqual(
            await computeTaskDigest([new Uint8Array([1, 2])]),
            await computeTaskDigest([Buffer.from([1, 2])]),
            'binary type is part of digest',
        );

        const bytes = Buffer.from([1, 2, 3]);
        assert.deepStrictEqual(
            await computeTaskDigest([Buffer.from(bytes)]),
            await computeTaskDigest([Buffer.from(bytes)]),
            'same binary bytes produce same digest',
        );
        assert.deepStrictEqual(
            await computeTaskDigest(['__qrpc_binary_data_id_a']),
            await computeTaskDigest(['__qrpc_binary_data_id_b']),
            'random binary placeholder ids are ignored',
        );
        assert.notDeepStrictEqual(
            await computeTaskDigest([Buffer.from([1, 2, 3])]),
            await computeTaskDigest([Buffer.from([1, 2, 4])]),
            'changed binary byte changes digest',
        );

        const store = new InMemoryTaskStore(() => 1000);
        const digest: QrpcTaskDigest = await computeTaskDigest(['x']);
        const created = store.begin('scope-a', recordOf('task-1'), digest);
        assert.strictEqual(created.status, 'created', 'scoped begin creates');
        assert.strictEqual(created.record?.version, 1, 'initial version');
        assert.deepStrictEqual(created.record?.digest, digest, 'digest stored separately');

        const sameKey = store.begin('scope-a', recordOf('task-2'), digest);
        assert.strictEqual(sameKey.status, 'existing', 'same scope/key returns existing');
        assert.strictEqual(sameKey.record?.taskId, 'task-1', 'existing task id returned');

        const otherScope = store.begin('scope-b', recordOf('task-1'), digest);
        assert.strictEqual(otherScope.status, 'created', 'same taskId isolated by scope');
        assert.strictEqual(store.get('scope-b', 'task-1')?.taskId, 'task-1', 'other scope readable');

        assert.strictEqual(
            store.update('scope-a', 'task-1', { expectedVersion: 99 }, { status: 'running' }),
            undefined,
            'stale version update rejected',
        );
        const running = store.update(
            'scope-a',
            'task-1',
            { expectedVersion: 1, expectedStatuses: ['queued'] },
            { status: 'running' },
        );
        assert.strictEqual(running?.status, 'running', 'condition update succeeds');
        assert.strictEqual(running?.version, 2, 'version incremented');

        store.deleteResult('scope-a', 'task-1');
        assert.strictEqual(store.get('scope-a', 'task-1')?.result, undefined, 'result body deleted independently');
        store.releaseIdempotency('scope-a', 'svc', 'work', 'key', 'task-2');
        assert.strictEqual(
            store.findByIdempotency('scope-a', 'svc', 'work', 'key')?.record.taskId,
            'task-1',
            'conditional release ignores a mismatched expected task id',
        );
        store.releaseIdempotency('scope-a', 'svc', 'work', 'key', 'task-1');
        assert.strictEqual(
            store.findByIdempotency('scope-a', 'svc', 'work', 'key'),
            undefined,
            'idempotency index released independently',
        );
    }

    // 2. Resource binding and sanitized task DTO.
    {
        const sessions = makeSessions();
        const service = new DeviceService();
        const hooks: PolicyHooks = {
            authCalls: [],
            getTaskResourceId: call => call.method === 'work' ? String(call.args[1] ?? '') : undefined,
        };
        const setup = createSetup(service, sessions, hooks);
        const created = await setup.invokeBusiness(
            'alice',
            'work',
            ['value', 'device-7'],
            { idempotencyKey: 'resource-key', meta: { secret: 'client-token', owner: 'mallory' } },
        );
        assert.strictEqual(created.isErr, false, 'resource task succeeds');
        const taskId = created.taskId!;
        assert.ok(hooks.authCalls!.some(item =>
            item.action === 'create' && item.task.resourceId === 'device-7',
        ), 'resourceId passed to create authorization');

        const viewResponse = await setup.invokeTask('alice', 'get', [taskId]);
        assert.strictEqual(viewResponse.isErr, false, 'task get succeeds');
        const view = viewResponse.remoteReturned;
        assert.strictEqual(view.resourceId, 'device-7', 'resourceId in view');
        assert.strictEqual(view.result.value, 'value', 'result in view');
        assert.strictEqual(Object.prototype.hasOwnProperty.call(view, 'meta'), false, 'meta removed from DTO');
        assert.strictEqual(Object.prototype.hasOwnProperty.call(view, 'owner'), false, 'owner removed from DTO');
        assert.strictEqual(Object.prototype.hasOwnProperty.call(view, 'digest'), false, 'digest removed from DTO');
        assert.strictEqual(Object.prototype.hasOwnProperty.call(view, 'version'), false, 'version removed from DTO');
        assert.strictEqual(Object.prototype.hasOwnProperty.call(view, 'idempotencyKey'), false, 'key removed from DTO');

        const internal = await setup.tasks.getScoped('t1:alice', taskId);
        assert.strictEqual(internal?.resourceId, 'device-7', 'resourceId persisted internally');
        assert.strictEqual(internal?.meta, undefined, 'client metadata not persisted in protected tasks');
        assert.ok(internal?.digest?.value, 'digest persisted internally');
    }

    // 3. B01: cross-scope get/getByKey/wait/cancel/replay isolation.
    {
        const sessions = makeSessions();
        const service = new DeviceService();
        const setup = createSetup(service, sessions);
        const aliceTask = await setup.invokeBusiness(
            'alice', 'work', ['alice-data'], { idempotencyKey: 'shared-key' },
        );
        const bobTask = await setup.invokeBusiness(
            'bob', 'work', ['bob-data'], { idempotencyKey: 'shared-key' },
        );
        assert.strictEqual(aliceTask.isErr, false, 'alice task succeeds');
        assert.strictEqual(bobTask.isErr, false, 'bob task succeeds');
        assert.notStrictEqual(aliceTask.taskId, bobTask.taskId, 'same key isolated by scope');
        assert.strictEqual(service.calls.work, 2, 'one execution per scope');
        const aliceTaskId = aliceTask.taskId!;

        const bobGet = await setup.invokeTask('bob', 'get', [aliceTaskId]);
        assert.strictEqual(bobGet.error?.code, QrpcErrorCode.TASK_NOT_FOUND, 'cross-scope get hidden');
        const bobByKey = await setup.invokeTask('bob', 'getByIdempotencyKey', ['svc', 'work', 'shared-key']);
        assert.strictEqual(bobByKey.remoteReturned.taskId, bobTask.taskId, 'getByKey scoped to caller');
        assert.strictEqual(bobByKey.remoteReturned.result.value, 'bob-data', 'bob gets own result');
        const bobWait = await setup.invokeTask('bob', 'wait', [aliceTaskId, 50]);
        assert.strictEqual(bobWait.error?.code, QrpcErrorCode.TASK_NOT_FOUND, 'cross-scope wait hidden');
        const bobCancel = await setup.invokeTask('bob', 'cancel', [aliceTaskId]);
        assert.strictEqual(bobCancel.error?.code, QrpcErrorCode.TASK_NOT_FOUND, 'cross-scope cancel hidden');
        const bobReplay = await setup.invokeBusiness(
            'bob', 'work', ['alice-data'], { taskId: aliceTaskId },
        );
        assert.strictEqual(bobReplay.error?.code, QrpcErrorCode.TASK_NOT_FOUND, 'cross-scope taskId replay hidden');

        const aliceGet = await setup.invokeTask('alice', 'get', [aliceTaskId]);
        assert.strictEqual(aliceGet.isErr, false, 'alice get succeeds');
        assert.strictEqual(aliceGet.remoteReturned.result.value, 'alice-data', 'alice result intact');
        assert.strictEqual(aliceGet.remoteReturned.status, 'succeeded', 'alice task succeeded');
        assert.strictEqual(service.calls.work, 2, 'cross-scope attempts did not execute business');

        const bobScopeAliceTask = await setup.tasks.getScoped('t1:bob', aliceTaskId);
        assert.strictEqual(bobScopeAliceTask, undefined, 'bob scope has no alice task');
    }

    // 4. B02: 20 concurrent identical submissions execute exactly once.
    {
        const sessions = makeSessions();
        const service = new DeviceService();
        const hooks: PolicyHooks = { authCalls: [] };
        const setup = createSetup(service, sessions, hooks);
        const responses = await Promise.all(
            Array.from({ length: 20 }, (_, index) => setup.invokeBusiness(
                'alice',
                'increment',
                [],
                { idempotencyKey: 'burst-key', id: `burst-${index}` },
            )),
        );
        assert.ok(responses.every(r => r.isErr === false), 'all concurrent callers succeed');
        assert.ok(responses.every(r => r.remoteReturned === 1), 'all receive the single result');
        const taskIds = new Set(responses.map(r => r.taskId));
        assert.strictEqual(taskIds.size, 1, 'all concurrent callers share one task id');
        assert.strictEqual(service.calls.increment, 1, 'device method executed exactly once');
        assert.ok(hooks.authCalls!.some(item => item.action === 'replay'), 'concurrent losers authorized as replay');
        assert.ok(hooks.authCalls!.some(item => item.action === 'readResult'), 'result delivery re-authorized');
    }

    // 5. B03: digest/method/scope isolation, taskId binding and ambiguity.
    {
        const sessions = makeSessions();
        const service = new DeviceService();
        const setup = createSetup(service, sessions);
        const first = await setup.invokeBusiness(
            'alice', 'work', ['a'], { idempotencyKey: 'conflict-key' },
        );
        assert.strictEqual(first.isErr, false, 'first task succeeds');
        const firstId = first.taskId!;

        const conflict = await setup.invokeBusiness(
            'alice', 'work', ['b'], { idempotencyKey: 'conflict-key' },
        );
        assert.strictEqual(conflict.error?.code, QrpcErrorCode.IDEMPOTENCY_CONFLICT, 'same key different params conflict');
        assert.strictEqual(service.calls.work, 1, 'conflict did not execute');

        const otherMethod = await setup.invokeBusiness(
            'alice', 'other', ['a'], { idempotencyKey: 'conflict-key' },
        );
        assert.strictEqual(otherMethod.isErr, false, 'different method isolated');
        assert.notStrictEqual(otherMethod.taskId, firstId, 'different method gets new task');
        assert.strictEqual(service.calls.other, 1, 'other method executed');

        const otherScope = await setup.invokeBusiness(
            'bob', 'work', ['a'], { idempotencyKey: 'conflict-key' },
        );
        assert.strictEqual(otherScope.isErr, false, 'different scope isolated');
        assert.notStrictEqual(otherScope.taskId, firstId, 'different scope gets new task');

        const crossMethodTaskId = await setup.invokeBusiness(
            'alice', 'other', ['a'], { taskId: firstId },
        );
        assert.strictEqual(
            crossMethodTaskId.error?.code,
            QrpcErrorCode.IDEMPOTENCY_CONFLICT,
            'taskId cannot replay another method',
        );
        assert.strictEqual(service.calls.other, 1, 'cross-method taskId did not execute');

        const second = await setup.invokeBusiness(
            'alice', 'work', ['s'], { idempotencyKey: 'second-key' },
        );
        const mismatched = await setup.invokeBusiness(
            'alice', 'work', ['a'], { taskId: firstId, idempotencyKey: 'second-key' },
        );
        assert.strictEqual(
            mismatched.error?.code,
            QrpcErrorCode.IDEMPOTENCY_CONFLICT,
            'taskId and idempotency key must point to same record',
        );
        assert.strictEqual(service.calls.work, 3, 'mismatched binding did not execute');

        const nonexistent = await setup.invokeBusiness(
            'alice', 'work', ['new'], { taskId: 'client-chosen-task-id' },
        );
        assert.strictEqual(nonexistent.error?.code, QrpcErrorCode.TASK_NOT_FOUND, 'client cannot create task id');
        assert.strictEqual(await setup.tasks.getScoped('t1:alice', 'client-chosen-task-id'), undefined, 'no task created');

        const ambiguous = await setup.invokeTask('alice', 'getByIdempotencyKey', ['conflict-key']);
        assert.strictEqual(ambiguous.error?.code, QrpcErrorCode.INVALID_REQUEST, 'ambiguous lookup rejected');
        assert.ok(/Ambiguous/i.test(ambiguous.error?.message ?? ''), 'ambiguous lookup message');

        const exactWork = await setup.invokeTask(
            'alice', 'getByIdempotencyKey', ['svc', 'work', 'conflict-key'],
        );
        assert.strictEqual(exactWork.remoteReturned.taskId, firstId, 'scoped exact key lookup work');
        const exactOther = await setup.invokeTask(
            'alice', 'getByIdempotencyKey', ['svc', 'other', 'conflict-key'],
        );
        assert.strictEqual(exactOther.remoteReturned.taskId, otherMethod.taskId, 'scoped exact key lookup other');

        const nested = await setup.invokeTask('alice', 'get', [firstId], { idempotencyKey: 'nested-key' });
        assert.strictEqual(nested.error?.code, QrpcErrorCode.INVALID_REQUEST, 'nested task operation rejected');
        assert.strictEqual(
            await setup.tasks.getByIdempotencyKeyScoped('t1:alice', 'svc', 'get', 'nested-key'),
            undefined,
            'nested operation creates no task',
        );

        assert.ok(second.taskId, 'second task created');
    }

    // 6. Policy denial before creation leaves no task record.
    {
        const sessions = makeSessions();
        const service = new DeviceService();
        const hooks: PolicyHooks = {
            getTaskResourceId: call => call.method === 'work' ? String(call.args[0] ?? '') : undefined,
            denyAuth: (_call, action, task) =>
                action === 'create' && task.resourceId === 'forbidden-device',
        };
        const setup = createSetup(service, sessions, hooks);
        const denied = await setup.invokeBusiness(
            'alice', 'work', ['forbidden-device'], { idempotencyKey: 'denied-key' },
        );
        assert.strictEqual(denied.error?.code, QrpcErrorCode.FORBIDDEN, 'create authorization denied');
        assert.strictEqual(denied.error?.data, undefined, 'task policy error data stripped');
        assert.strictEqual(service.calls.work ?? 0, 0, 'denied task not executed');
        assert.strictEqual(
            await setup.tasks.getByIdempotencyKeyScoped('t1:alice', 'svc', 'work', 'denied-key'),
            undefined,
            'denied task not stored',
        );
    }

    // 7. B04: revoke during wait denies delivery; record survives for audit/reconcile.
    {
        const sessions = makeSessions();
        const service = new DeviceService();
        let release!: () => void;
        service.gate = new Promise<void>(resolve => { release = resolve; });
        const hooks: PolicyHooks = { authCalls: [] };
        const setup = createSetup(service, sessions, hooks);

        const creating = setup.invokeBusiness(
            'alice', 'deferred', [], { idempotencyKey: 'wait-key', id: 'create-deferred' },
        );
        let record: QrpcTaskRecord | undefined;
        await waitFor(async () => {
            record = await setup.tasks.getByIdempotencyKeyScoped('t1:alice', 'svc', 'deferred', 'wait-key');
            return record?.status === 'running';
        });
        const taskId = record!.taskId;

        const waiting = setup.invokeTask('alice', 'wait', [taskId, 1000], { id: 'wait-deferred' });
        await waitFor(() => hooks.authCalls!.some(item => item.action === 'wait'));

        sessions.get('alice')!.active = false;
        release();
        const createdResponse = await creating;
        assert.strictEqual(createdResponse.isErr, false, 'already-started task retains real result');

        const waitResponse = await waiting;
        assert.strictEqual(waitResponse.isErr, true, 'wait result not delivered after revocation');
        assert.strictEqual(waitResponse.error?.code, QrpcErrorCode.FORBIDDEN, 'wait denied with FORBIDDEN');
        assert.strictEqual(waitResponse.remoteReturned, undefined, 'no result leaked by wait');

        const postQuery = await setup.invokeTask('alice', 'get', [taskId]);
        assert.strictEqual(postQuery.isErr, true, 'revoked query denied');
        assert.strictEqual(postQuery.error?.code, QrpcErrorCode.UNAUTHORIZED, 'session revoked');
        assert.strictEqual(postQuery.remoteReturned, undefined, 'no result leaked by query');

        const stored = await setup.tasks.getScoped('t1:alice', taskId);
        assert.strictEqual(stored?.status, 'succeeded', 'original task record remains succeeded');
        assert.strictEqual(stored?.result, 'deferred-done', 'original result preserved internally');
    }

    // 8. B05: binary replay, placeholder stability and changed bytes conflict.
    {
        const sessions = makeSessions();
        const service = new DeviceService();
        const setup = createSetup(service, sessions);
        const first = await setup.invokeBusiness(
            'alice', 'binary', [Buffer.from([1, 2, 3])], { idempotencyKey: 'binary-key' },
        );
        assert.strictEqual(first.isErr, false, 'binary task succeeds');
        assert.strictEqual(first.remoteReturned, 3, 'binary result');

        const replay = await setup.invokeBusiness(
            'alice', 'binary', [Buffer.from([1, 2, 3])], { idempotencyKey: 'binary-key' },
        );
        assert.strictEqual(replay.isErr, false, 'same bytes replay succeeds');
        assert.strictEqual(replay.taskId, first.taskId, 'same bytes reuse task');
        assert.strictEqual(service.calls.binary, 1, 'same bytes executed once');

        const conflict = await setup.invokeBusiness(
            'alice', 'binary', [Buffer.from([1, 2, 4])], { idempotencyKey: 'binary-key' },
        );
        assert.strictEqual(conflict.error?.code, QrpcErrorCode.IDEMPOTENCY_CONFLICT, 'changed byte conflicts');
        assert.strictEqual(service.calls.binary, 1, 'changed byte did not execute');

        const placeholderFirst = await setup.invokeBusiness(
            'alice', 'work', ['__qrpc_binary_data_id_a'], { idempotencyKey: 'placeholder-key' },
        );
        const placeholderSecond = await setup.invokeBusiness(
            'alice', 'work', ['__qrpc_binary_data_id_b'], { idempotencyKey: 'placeholder-key' },
        );
        assert.strictEqual(placeholderSecond.isErr, false, 'different placeholder id replays');
        assert.strictEqual(placeholderSecond.taskId, placeholderFirst.taskId, 'placeholder ids share digest');
        assert.strictEqual(service.calls.work, 1, 'placeholder replay executed once');
    }

    console.log('all task isolation tests passed');
};

main().catch(e => {
    console.error(e);
    process.exit(1);
});
