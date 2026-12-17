import assert from 'assert';
import express from 'express';
import http from 'http';
import { WebSocket, WebSocketServer } from 'ws';

import { qRPCServer } from '../remote';
import { QrpcServiceRegistry } from '../registry';
import {
    QrpcTaskRecord,
    QrpcTaskRegistry,
    QrpcTaskService,
    QRPC_TASK_SERVICE,
} from '../tasks';
import { QrpcError, QrpcErrorCode } from '../errors';
import { dispatchCall } from '../remote-channel/dispatch';
import { QrpcWsServer } from '../remote-channel/wsServer';
import { QrpcParser } from '../remote-channel/qrpcParser';
import { QrpcClientFactory } from '../local';
import { FetchChannel } from '../local-channel/fetch';
import { WebSocketChannel } from '../local-channel/websocket';
import { QrpcMetricsRegistry, QrpcMetricName } from '../metrics';
import {
    ServerPolicy,
    TaskPolicy,
    getPolicyAuditQueueStats,
} from '../policy';
import { QrpcLogger, QrpcLogEvent, sanitizeValue } from '../utils/redaction';
import { rpcRequest } from '../interfaces';

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

const waitFor = async (predicate: () => boolean | Promise<boolean>, timeoutMs = 2000): Promise<void> => {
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

const sessions = new Map<string, Session>([
    ['alice', { userId: 'alice', active: true }],
]);

const makePolicy = (hooks: {
    beforeCall?: (call: any) => Promise<void> | void;
    afterCall?: (call: any, outcome: any) => Promise<void> | void;
    logger?: QrpcLogger;
} = {}): ServerPolicy<Identity, any> => ({
    async resolveContext(input: any) {
        const session = sessions.get(String(input?.token ?? 'alice'));
        if (!session || !session.active) {
            throw new QrpcError({ code: QrpcErrorCode.UNAUTHORIZED, message: 'Invalid session.', origin: 'remote' });
        }
        return { tenantId: 't1', userId: session.userId };
    },
    async beforeCall(call) {
        await hooks.beforeCall?.(call);
    },
    async afterCall(call, outcome) {
        await hooks.afterCall?.(call, outcome);
    },
});

const makeTaskPolicy = (resourceId?: (call: any) => string | undefined): TaskPolicy<Identity> => ({
    getTaskScope: async ({ context }) => `${context.tenantId}:${context.userId}`,
    getTaskResourceId: resourceId ? async (call) => resourceId(call) : undefined,
    async authorizeTask() {
        // Permissive in quota/limit tests.
    },
});

class QuotaService {
    public calls: Record<string, number> = {};
    public gates = new Map<string, { started: Promise<void>; startedResolve: () => void; finish: (value: any) => void }>();

    registerGate(id: string) {
        let startedResolve!: () => void;
        const started = new Promise<void>(resolve => { startedResolve = resolve; });
        const gate = {
            started,
            startedResolve,
            finish: (_value: any) => undefined as void,
        };
        this.gates.set(id, gate);
        return gate;
    }


    private count(method: string): void {
        this.calls[method] = (this.calls[method] ?? 0) + 1;
    }

    async work(value: string) {
        this.count('work');
        return value;
    }

    async slow(id: string) {
        this.count('slow');
        const gate = this.gates.get(id);
        if (!gate) {
            throw new Error(`Unknown gate '${id}'.`);
        }
        gate.startedResolve();
        return new Promise<any>(resolve => {
            gate.finish = resolve;
            const signal = (this as any).__signal;
            void signal;
        });
    }

    async gated(id: string) {
        this.count('gated');
        const gate = this.gates.get(id);
        if (!gate) {
            throw new Error(`Unknown gate '${id}'.`);
        }
        gate.startedResolve();
        return new Promise<any>(resolve => {
            gate.finish = resolve;
        });
    }

    async notifyOnly(value: any) {
        this.count('notifyOnly');
        this.calls.notifyCount = (this.calls.notifyCount ?? 0) + 1;
        return value;
    }
}

/** Gateway service whose method blocks until the test releases its gate. */
class GateService {
    public calls = 0;
    public notified: any[] = [];
    public gates = new Map<string, {
        started: Promise<void>;
        resolveStarted: () => void;
        finish: (value?: any) => void;
    }>();

    register(id: string) {
        let startedResolve!: () => void;
        const started = new Promise<void>(resolve => { startedResolve = resolve; });
        const gate = {
            started,
            resolveStarted: startedResolve,
            finish: (_value?: any) => undefined as void,
        };
        this.gates.set(id, gate);
        return gate;
    }

    async slow(id: string) {
        this.calls++;
        const gate = this.gates.get(id);
        if (!gate) {
            throw new Error(`Unknown gate '${id}'.`);
        }
        gate.resolveStarted();
        return new Promise<any>(resolve => {
            gate.finish = resolve;
        });
    }

    async notifyOnly(value: any) {
        this.notified.push(value);
    }
}

const createServerRegistry = (service: any) => {
    const registry = new QrpcServiceRegistry().register('svc', new qRPCServer<any>(service));
    return { registry };
};

const main = async () => {
    // 1. Metrics registry bounds: series cap + overflow bucket + sample cap + label redaction.
    {
        const registry = new QrpcMetricsRegistry({ maxSeries: 3, maxSamplesPerSeries: 5 });
        for (let i = 0; i < 20; i++) {
            registry.onMetric({
                name: QrpcMetricName.CALL_TOTAL,
                type: 'counter',
                value: 1,
                labels: { service: `svc-${i}`, taskId: `task-secret-${i}` },
                timestamp: 1000 + i,
            });
        }
        for (let i = 0; i < 20; i++) {
            registry.onMetric({
                name: QrpcMetricName.CALL_DURATION_MS,
                type: 'histogram',
                value: i,
                labels: { service: 'svc', method: 'work' },
                timestamp: 1000 + i,
            });
        }
        const snapshot = registry.snapshot();
        const counterKeys = Object.keys(snapshot.counters);
        assert.ok(counterKeys.length <= 4, `series bounded (${counterKeys.length})`);
        assert.ok(counterKeys.some(key => key.includes('overflow=true')), 'overflow bucket present');
        assert.ok(counterKeys.every(key => !key.includes('task-secret-')), 'task ids never become metric labels');
        const histogramKeys = Object.keys(snapshot.histograms);
        assert.strictEqual(histogramKeys.length, 1, 'histogram series bounded');
        assert.strictEqual(snapshot.histograms[histogramKeys[0]].count, 5, 'histogram sample cap enforced');
        assert.strictEqual(snapshot.counters[counterKeys.find(k => k.includes('overflow=true'))!] > 0, true, 'overflow accumulates');
    }

    // 2. Dispatch metrics coalesce unknown routes and ignore arbitrary method/service names.
    {
        const service = { async read() { return 'ok'; } };
        const server = createServerRegistry(service).registry;
        const metrics = new QrpcMetricsRegistry();
        await dispatchCall(server, makeRequest('read', [], 'svc'), { metrics });
        await dispatchCall(server, makeRequest('unknown-method-attacker', [], 'svc'), { metrics });
        await dispatchCall(server, makeRequest('read', [], 'unknown-service-attacker'), { metrics });
        const snapshot = metrics.snapshot();
        const keys = Object.keys(snapshot.counters).filter(key => key.startsWith(QrpcMetricName.CALL_TOTAL));
        assert.ok(keys.some(key => key.includes('service=svc') && key.includes('method=read')), 'canonical route labels used');
        assert.ok(keys.some(key => key.includes('service=unknown') && key.includes('method=unknown')), 'unknown routes merged');
        assert.ok(keys.every(key => !key.includes('attacker')), 'attacker-controlled names not used as labels');
    }

    // 3. Response/log redaction and structured logger isolation.
    {
        const logs: QrpcLogEvent[] = [];
        const logger: QrpcLogger = event => { logs.push(event); };
        const service = {
            async work() { return 'ok'; },
            async secret() { return 'should-not-run'; },
            async leakQrpc() {
                throw new QrpcError({
                    code: QrpcErrorCode.INTERNAL_ERROR,
                    message: 'leak token=business-secret',
                    origin: 'remote',
                    data: {
                        token: 'secret-token',
                        headers: { authorization: 'Bearer super-secret-bearer', cookie: 'sid=abc' },
                        binary: Buffer.from([1, 2, 3]),
                        stack: 'Error: x\n    at leakQrpc (/srv/file.ts:1:1)',
                    },
                });
            },
            async leakError() {
                throw new Error('leaked token=top-secret\n    at handler (/srv/app.ts:10:5)');
            },
        };
        const server = new qRPCServer<any>(service);
        const policy = makePolicy({
            logger,
            async beforeCall(call) {
                if (call.method === 'secret') {
                    throw new QrpcError({
                        code: QrpcErrorCode.FORBIDDEN,
                        message: 'denied token=policy-secret',
                        origin: 'remote',
                        data: { secret: 'policy-data-secret', stack: 'Error\n at policy' },
                    });
                }
            },
        });
        const taskPolicy = makeTaskPolicy();
        const base = { policy, taskPolicy, policyMode: 'required' as const, policyInput: { token: 'alice' } };

        const denied = await dispatchCall(server, makeRequest('secret'), { ...base, logger });
        const deniedText = JSON.stringify(denied);
        assert.ok(!deniedText.includes('policy-secret'), 'response message credential redacted');
        assert.ok(!deniedText.includes('policy-data-secret'), 'response policy data stripped');
        assert.ok(!deniedText.includes(' at policy'), 'response stack stripped');
        assert.ok(logs.length >= 1, 'policy failure logged');
        assert.ok(!JSON.stringify(logs).includes('policy-secret'), 'logs contain no credentials');
        assert.ok(!JSON.stringify(logs).includes(' at policy'), 'logs contain no stack');

        const leakedQrpc = await dispatchCall(server, makeRequest('leakQrpc'), { ...base, logger });
        const leakedQrpcText = JSON.stringify(leakedQrpc);
        assert.ok(!leakedQrpcText.includes('business-secret'), 'business error message redacted');
        assert.ok(!leakedQrpcText.includes('secret-token'), 'business error token redacted');
        assert.ok(!leakedQrpcText.includes('super-secret-bearer'), 'authorization header redacted');
        assert.ok(!leakedQrpcText.includes('sid=abc'), 'cookie redacted');
        assert.ok(!leakedQrpcText.includes(' at leakQrpc'), 'business stack redacted');
        assert.ok(leakedQrpcText.includes('[Binary 3 bytes]'), 'binary body replaced with descriptor');

        const leakedError = await dispatchCall(server, makeRequest('leakError'), { ...base, logger });
        const leakedErrorText = JSON.stringify(leakedError);
        assert.ok(!leakedErrorText.includes('top-secret'), 'thrown Error credential redacted');
        assert.ok(!leakedErrorText.includes(' at handler'), 'thrown Error stack redacted');

        const sanitized = sanitizeValue({ nested: { password: 'p', token: 't' }, data: 'safe' });
        assert.deepStrictEqual(sanitized, { nested: { password: '[REDACTED]', token: '[REDACTED]' }, data: 'safe' }, 'sanitizeValue recursive');
    }

    // 4. Bounded audit queue drops excess observation work and counts failures.
    {
        let releaseGate!: () => void;
        const gate = new Promise<void>(resolve => { releaseGate = resolve; });
        let afterCalls = 0;
        const metrics = new QrpcMetricsRegistry();
        const logs: QrpcLogEvent[] = [];
        const logger: QrpcLogger = event => { logs.push(event); };
        const policy = makePolicy({
            logger,
            async afterCall() {
                afterCalls++;
                if (afterCalls === 1) {
                    await gate;
                }
            },
        });
        const service = { async work(value: string) { return value; } };
        const server = new qRPCServer<any>(service);
        const base = {
            policy,
            taskPolicy: makeTaskPolicy(),
            policyMode: 'required' as const,
            policyInput: { token: 'alice' },
            metrics,
            logger,
            maxAuditQueue: 1,
            afterCallTimeoutMs: 5000,
        };
        const first = dispatchCall(server, makeRequest('work', ['1']), base);
        await waitFor(() => afterCalls === 1);
        const second = dispatchCall(server, makeRequest('work', ['2']), base);
        await wait(15);
        const third = await dispatchCall(server, makeRequest('work', ['3']), base);
        assert.strictEqual(third.remoteReturned, '3', 'queue-full observation does not fail call');
        const stats = getPolicyAuditQueueStats(policy)!;
        assert.strictEqual(stats.dropped, 1, 'audit queue dropped excess hook');
        assert.strictEqual(stats.queued, 1, 'one audit hook queued');
        const snapshotDropped = metrics.snapshot().counters;
        assert.ok(
            Object.keys(snapshotDropped).some(k => k.startsWith(QrpcMetricName.AUDIT_DROPPED_TOTAL)),
            'audit dropped metric recorded',
        );
        assert.ok(logs.some(l => /Audit hook dropped/.test(l.message)), 'audit drop warned via logger');
        releaseGate();
        const [r1, r2] = await Promise.all([first, second]);
        assert.strictEqual(r1.remoteReturned, '1', 'first call unaffected');
        assert.strictEqual(r2.remoteReturned, '2', 'second call unaffected');
        assert.strictEqual(afterCalls, 2, 'dropped hook not executed');
    }
    {
        const metrics = new QrpcMetricsRegistry();
        const policy = makePolicy({
            async afterCall() {
                throw new Error('audit backend down');
            },
        });
        const service = { async work() { return 'ok'; } };
        const server = new qRPCServer<any>(service);
        const response = await dispatchCall(server, makeRequest('work'), {
            policy,
            taskPolicy: makeTaskPolicy(),
            policyMode: 'required',
            policyInput: { token: 'alice' },
            metrics,
            afterCallTimeoutMs: 100,
        });
        assert.strictEqual(response.remoteReturned, 'ok', 'audit failure does not change result');
        const keys = Object.keys(metrics.snapshot().counters);
        assert.ok(keys.some(key => key.startsWith(QrpcMetricName.AUDIT_FAILURES_TOTAL)), 'audit failure metric recorded');
    }

    // 5. Task quotas: record count, single/total result bytes, waiters and recovery.
    {
        const service = new QuotaService();
        const server = new qRPCServer<any>(service);
        const tasks = new QrpcTaskRegistry({ maxTaskRecords: 2 });
        const registry = new QrpcServiceRegistry()
            .register('svc', server)
            .register(QRPC_TASK_SERVICE, new qRPCServer<any>(new QrpcTaskService(tasks)));
        const invoke = (token: string, method: string, args: any[] = [], extra: any = {}) => dispatchCall(
            registry,
            makeRequest(method, args, 'svc'),
            {
                policy: makePolicy(),
                taskPolicy: makeTaskPolicy(),
                policyMode: 'required',
                taskRegistry: tasks,
                policyInput: { token },
                ...extra,
            },
        );
        const invokeTask = (token: string, method: string, args: any[] = []) => dispatchCall(
            registry,
            makeRequest(method, args, QRPC_TASK_SERVICE),
            {
                policy: makePolicy(),
                taskPolicy: makeTaskPolicy(),
                policyMode: 'required',
                taskRegistry: tasks,
                policyInput: { token },
            },
        );
        const a = await invoke('alice', 'work', ['a'], { idempotencyKey: 'q-a' });
        const b = await invoke('alice', 'work', ['b'], { idempotencyKey: 'q-b' });
        assert.strictEqual(a.isErr, false, 'first task succeeds');
        assert.strictEqual(b.isErr, false, 'second task succeeds');
        const c = await invoke('alice', 'work', ['c'], { idempotencyKey: 'q-c' });
        assert.strictEqual(c.error?.code, QrpcErrorCode.OVERLOADED, 'record quota rejects creation');
        assert.strictEqual(service.calls.work, 2, 'over-quota task not executed');
        assert.strictEqual(await tasks.getByIdempotencyKeyScoped('t1:alice', 'svc', 'work', 'q-c'), undefined, 'over-quota task not stored');

        // Quota recovers after result/idempotency expiry (tombstones do not consume live quota).
        // Use a fresh registry with short retention so stats can expire the records.
        void invokeTask;
    }
    {
        let now = 1000;
        const service = new QuotaService();
        const server = new qRPCServer<any>(service);
        const tasks = new QrpcTaskRegistry({
            clock: () => now,
            maxTaskRecords: 1,
            resultRetentionMs: 10,
            idempotencyRetentionMs: 20,
        });
        const dispatch = (method: string, args: any[], extra: any = {}) => dispatchCall(
            server,
            makeRequest(method, args, 'svc'),
            {
                policy: makePolicy(),
                taskPolicy: makeTaskPolicy(),
                policyMode: 'required',
                taskRegistry: tasks,
                policyInput: { token: 'alice' },
                ...extra,
            },
        );
        const first = await dispatch('work', ['one'], { idempotencyKey: 'quota-recover-1' });
        assert.strictEqual(first.isErr, false, 'first task within quota');
        const blocked = await dispatch('work', ['two'], { idempotencyKey: 'quota-recover-2' });
        assert.strictEqual(blocked.error?.code, QrpcErrorCode.OVERLOADED, 'second task blocked by record quota');
        now = 1030;
        await tasks.scopedTaskStore!.purgeExpired(now);
        const recovered = await dispatch('work', ['two'], { idempotencyKey: 'quota-recover-2' });
        assert.strictEqual(recovered.isErr, false, 'record quota recovers after expiry');
    }
    {
        const service = new QuotaService();
        const server = new qRPCServer<any>(service);
        const tasks = new QrpcTaskRegistry({
            maxSingleResultBytes: 20,
            maxTaskRecords: 10,
        });
        const response = await dispatchCall(server, makeRequest('work', ['x'.repeat(100)], 'svc'), {
            policy: makePolicy(),
            taskPolicy: makeTaskPolicy(call => call.method === 'work' ? 'device-1' : undefined),
            policyMode: 'required',
            taskRegistry: tasks,
            policyInput: { token: 'alice' },
            idempotencyKey: 'oversized-result',
        });
        assert.strictEqual(response.error?.code, QrpcErrorCode.OVERLOADED, 'single result limit rejects storage');
        const record = await tasks.getByIdempotencyKeyScoped('t1:alice', 'svc', 'work', 'oversized-result');
        assert.strictEqual(record?.status, 'failed', 'oversized result task failed');
        assert.strictEqual(record?.error?.code, QrpcErrorCode.OVERLOADED, 'oversized result error stored');
        assert.strictEqual(record?.resourceId, 'device-1', 'execution credential retained');
    }
    {
        let now = 2000;
        const service = new QuotaService();
        const server = new qRPCServer<any>(service);
        const tasks = new QrpcTaskRegistry({
            clock: () => now,
            maxSingleResultBytes: 40,
            maxTotalResultBytes: 40,
            resultRetentionMs: 10,
            idempotencyRetentionMs: 100,
        });
        const dispatch = (value: string, key: string) => dispatchCall(
            server,
            makeRequest('work', [value], 'svc'),
            {
                policy: makePolicy(),
                taskPolicy: makeTaskPolicy(),
                policyMode: 'required',
                taskRegistry: tasks,
                policyInput: { token: 'alice' },
                idempotencyKey: key,
            },
        );
        const first = await dispatch('a'.repeat(25), 'total-1');
        assert.strictEqual(first.isErr, false, 'first result within total quota');
        const second = await dispatch('b'.repeat(25), 'total-2');
        assert.strictEqual(second.error?.code, QrpcErrorCode.OVERLOADED, 'total result quota rejects storage');
        now = 2010;
        await tasks.scopedTaskStore!.purgeExpired(now);
        const third = await dispatch('c'.repeat(25), 'total-3');
        assert.strictEqual(third.isErr, false, 'result quota recovers after result retention cleanup');
    }
    {
        const service = new QuotaService();
        const gate = service.registerGate('wait-1');
        const server = new qRPCServer<any>(service);
        const tasks = new QrpcTaskRegistry({ maxWaiters: 1, defaultWaitTimeoutMs: 2000 });
        const taskServer = new qRPCServer<any>(new QrpcTaskService(tasks));
        const registry = new QrpcServiceRegistry()
            .register('svc', server)
            .register(QRPC_TASK_SERVICE, taskServer);
        const common = {
            policy: makePolicy(),
            taskPolicy: makeTaskPolicy(),
            policyMode: 'required' as const,
            taskRegistry: tasks,
            policyInput: { token: 'alice' },
        };
        const creating = dispatchCall(registry, makeRequest('gated', ['wait-1'], 'svc'), {
            ...common,
            idempotencyKey: 'waiter-task',
        });
        await gate.started;
        const record = await tasks.getByIdempotencyKeyScoped('t1:alice', 'svc', 'gated', 'waiter-task');
        const taskId = record!.taskId;
        const firstWait = dispatchCall(registry, makeRequest('wait', [taskId, 2000], QRPC_TASK_SERVICE), common);
        await wait(20);
        const secondWait = await dispatchCall(registry, makeRequest('wait', [taskId, 2000], QRPC_TASK_SERVICE), common);
        assert.strictEqual(secondWait.error?.code, QrpcErrorCode.OVERLOADED, 'waiter quota rejects excess waiter');
        assert.ok(/waiters/i.test(secondWait.error?.message ?? ''), 'waiter quota message');
        gate.finish('waited-done');
        const waited = await firstWait;
        assert.strictEqual(waited.remoteReturned?.result, 'waited-done', 'first waiter completes');
        const created = await creating;
        assert.strictEqual(created.isErr, false, 'task completes after waiter release');
        const afterWait = await dispatchCall(registry, makeRequest('wait', [taskId, 100], QRPC_TASK_SERVICE), common);
        assert.strictEqual(afterWait.isErr, false, 'waiter slot released after wait');
    }

    // 6. WebSocket call queue / notify quota and recovery.
    {
        const service = new GateService();
        const metrics = new QrpcMetricsRegistry();
        const wss = new WebSocketServer({ noServer: true });
        const httpServer = http.createServer();
        httpServer.on('upgrade', (req, socket, head) => {
            wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
        });
        const wsServer = new QrpcWsServer(new qRPCServer<any>(service), {
            wss,
            metrics,
            maxConcurrentCalls: 1,
            maxProcessConcurrentCalls: 1,
            maxQueuedCalls: 1,
            maxQueuedBytes: 1024,
            maxProcessQueuedCalls: 10,
            maxProcessQueuedBytes: 4096,
        });
        await new Promise<void>(resolve => httpServer.listen(0, '127.0.0.1', () => resolve()));
        const port = (httpServer.address() as any).port;
        const channel = new WebSocketChannel(`ws://127.0.0.1:${port}/rpc`, {
            WebSocket: WebSocket as any,
            binaryType: 'uint8array',
            heartbeatInterval: 0,
            maxPending: 100,
        });
        const client = new QrpcClientFactory(channel, 'svc');
        try {
            const g1 = service.register('s1');
            const g2 = service.register('s2');
            const g3 = service.register('s3');
            const g4 = service.register('s4');
            const call1 = client.call<string>('slow', ['s1']);
            await g1.started;

            // Queue bytes limit rejects an oversized queued call.
            await assert.rejects(
                () => client.call<string>('slow', ['x'.repeat(2000)]),
                (e: any) => e instanceof QrpcError && e.code === QrpcErrorCode.OVERLOADED,
                'queued call bytes quota rejects',
            );
            // One small call fits in the queue; a second exceeds queue count.
            const call2 = client.call<string>('slow', ['s2']);
            await wait(20);
            await assert.rejects(
                () => client.call<string>('slow', ['s3']),
                (e: any) => e instanceof QrpcError && e.code === QrpcErrorCode.OVERLOADED,
                'queued call count quota rejects',
            );

            // Notify is rejected while the connection/process is saturated.
            await channel.notify('notifyOnly', ['rejected'], 'svc');
            await wait(30);
            assert.deepStrictEqual(service.notified, [], 'notify rejected at capacity');
            const rejectedCounters = metrics.snapshot().counters;
            assert.ok(
                Object.keys(rejectedCounters).some(k => k.startsWith(QrpcMetricName.OVERLOADED_REJECTED_TOTAL)),
                'overloaded call metric recorded',
            );
            assert.ok(
                Object.keys(rejectedCounters).some(k => k.startsWith(QrpcMetricName.NOTIFY_REJECTED_TOTAL)),
                'notify rejected metric recorded',
            );

            g1.finish('s1-done');
            assert.strictEqual(await call1, 's1-done', 'first call completes');
            await g2.started;
            g2.finish('s2-done');
            assert.strictEqual(await call2, 's2-done', 'queued call completes');
            assert.strictEqual(service.calls, 2, 'only accepted calls executed');

            // Queue drained and notify works again.
            const call4 = client.call<string>('slow', ['s4']);
            await g4.started;
            g4.finish('s4-done');
            assert.strictEqual(await call4, 's4-done', 'new call works after queue drains');
            await channel.notify('notifyOnly', ['ok'], 'svc');
            await waitFor(() => service.notified.includes('ok'));
            assert.ok(service.calls >= 3, 'accepted calls executed');
        } finally {
            channel.close();
            await new Promise<void>(resolve => wsServer.close(() => resolve()));
            wss.close();
            await new Promise<void>(resolve => httpServer.close(() => resolve()));
        }
    }

    // 7. Stream limits: per-connection stream count, buffered bytes and idle timeout.
    {
        class StreamService {
            async ping() { return 'pong'; }
        }
        const metrics = new QrpcMetricsRegistry();
        const wss = new WebSocketServer({ noServer: true });
        const httpServer = http.createServer();
        httpServer.on('upgrade', (req, socket, head) => {
            wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
        });
        const wsServer = new QrpcWsServer(new qRPCServer<any>(new StreamService()), {
            wss,
            metrics,
            maxStreamsPerConnection: 2,
            maxProcessStreams: 3,
            maxStreamBufferedBytes: 20,
            streamIdleTimeoutMs: 40,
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
            await client.call('ping');
            const [connection] = wsServer.getConnections();
            const stream1 = connection.openStream();
            const stream2 = connection.openStream();
            assert.throws(
                () => connection.openStream(),
                (e: any) => e instanceof QrpcError && e.code === QrpcErrorCode.OVERLOADED,
                'stream count limit rejects excess stream',
            );
            assert.ok(
                Object.keys(metrics.snapshot().counters).some(k => k.startsWith(QrpcMetricName.STREAM_REJECTED_TOTAL)),
                'stream rejection metric recorded',
            );

            // Buffered bytes limit ends the oversized stream and releases its slot.
            await assert.rejects(
                () => stream1.write('z'.repeat(100)),
                (e: any) => e instanceof QrpcError && e.code === QrpcErrorCode.OVERLOADED,
                'stream buffer quota rejects oversized write',
            );
            assert.strictEqual(connection.streamCount, 1, 'overflowing stream released');

            // Idle timeout ends an idle stream and releases its slot.
            await stream2.end();
            await waitFor(() => connection.streamCount === 0);
            const idle = connection.openStream();
            assert.ok(idle.id, 'new stream opened');
            await waitFor(() => connection.streamCount === 0, 500);
            const activeStreams = wsServer.getStats().streams;
            assert.strictEqual(activeStreams, 0, 'idle stream released');
            const fresh = connection.openStream();
            await fresh.end();
        } finally {
            channel.close();
            await new Promise<void>(resolve => wsServer.close(() => resolve()));
            wss.close();
            await new Promise<void>(resolve => httpServer.close(() => resolve()));
        }
    }

    // 8. HTTP JSON body limit still rejects oversized payloads.
    {
        const service = { async echo(value: string) { return value; } };
        const server = new qRPCServer<any>(service);
        const app = express();
        app.post('/rpc', QrpcParser.rpc(server, { limit: '128b' }));
        app.use((err: any, _req: any, res: any, _next: any) => {
            res.status(413).json({
                isErr: true,
                error: { code: QrpcErrorCode.OVERLOADED, message: 'Request too large.', origin: 'transport' },
            });
        });
        const httpServer = app.listen(0, '127.0.0.1');
        await new Promise<void>(resolve => httpServer.once('listening', () => resolve()));
        const port = (httpServer.address() as any).port;
        try {
            const client = new QrpcClientFactory(
                new FetchChannel(`http://127.0.0.1:${port}/rpc`, { mode: 'json' }),
                'svc',
            );
            await assert.rejects(
                () => client.call('echo', ['x'.repeat(1000)]),
                (e: any) => e instanceof QrpcError && (e.code === QrpcErrorCode.OVERLOADED || e.code === QrpcErrorCode.HTTP_ERROR),
                'oversized HTTP JSON rejected',
            );
            const ok = await client.call('echo', ['ok']);
            assert.strictEqual(ok, 'ok', 'normal HTTP JSON still works');
        } finally {
            await new Promise<void>(resolve => httpServer.close(() => resolve()));
        }
    }

    console.log('all resource limit and observability tests passed');
};

main().catch(e => {
    console.error(e);
    process.exit(1);
});
