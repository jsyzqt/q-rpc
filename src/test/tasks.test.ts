import assert from 'assert';
import http from 'http';
import { WebSocket, WebSocketServer } from 'ws';

import { qRPCServer, getRpcCallContext } from '../remote';
import { QrpcServiceRegistry } from '../registry';
import { QrpcTaskRegistry, QrpcTaskService, QRPC_TASK_SERVICE } from '../tasks';
import { QrpcMetricsRegistry } from '../metrics';
import { QrpcErrorCode } from '../errors';
import { dispatchCall } from '../remote-channel/dispatch';
import { QrpcClientFactory } from '../local';
import { WebSocketChannel } from '../local-channel/websocket';
import { QrpcWsServer } from '../remote-channel/wsServer';
import { rpcRequest } from '../interfaces';

class TaskService {
    public calls = 0;
    public lastContext: any;

    async increment() {
        this.calls++;
        this.lastContext = getRpcCallContext();
        return this.calls;
    }

    async slow(ms: number) {
        const signal = getRpcCallContext()?.signal;
        return new Promise<string>((resolve, reject) => {
            const timer = setTimeout(() => resolve('done'), ms);
            if (!signal) {
                return;
            }
            if (signal.aborted) {
                clearTimeout(timer);
                reject(new Error('aborted'));
                return;
            }
            signal.addEventListener('abort', () => {
                clearTimeout(timer);
                reject(new Error('aborted'));
            });
        });
    }
}

const makeRequest = (method: string, args: any[] = [], additionID = 'svc', id = 'req-1'): rpcRequest => ({
    mjRPCClient: '2.0',
    method,
    args,
    additionID,
    id,
});

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

const main = async () => {
    // 1. Unit: context, idempotent replay, concurrency, cancel and metrics.
    {
        const service = new TaskService();
        const server = new qRPCServer<TaskService>(service);
        const tasks = new QrpcTaskRegistry();
        const metrics = new QrpcMetricsRegistry();

        const first = await dispatchCall(server, makeRequest('increment'), {
            transport: 'unit',
            idempotencyKey: 'unit-key',
            taskRegistry: tasks,
            metrics,
        });
        assert.strictEqual(first.isErr, false, 'task call succeeds');
        assert.strictEqual(first.remoteReturned, 1, 'task result');
        assert.ok(typeof first.taskId === 'string' && first.taskId.length > 0, 'task id returned');

        assert.strictEqual(service.lastContext.requestId, 'req-1', 'context requestId');
        assert.strictEqual(service.lastContext.service, 'svc', 'context service');
        assert.strictEqual(service.lastContext.method, 'increment', 'context method');
        assert.strictEqual(service.lastContext.transport, 'unit', 'context transport');
        assert.strictEqual(service.lastContext.idempotencyKey, 'unit-key', 'context idempotencyKey');
        assert.strictEqual(service.lastContext.taskId, first.taskId, 'context taskId');

        const replay = await dispatchCall(server, makeRequest('increment', [], 'svc', 'req-2'), {
            transport: 'unit',
            idempotencyKey: 'unit-key',
            taskRegistry: tasks,
            metrics,
        });
        assert.strictEqual(replay.remoteReturned, 1, 'idempotent result replayed');
        assert.strictEqual(replay.taskId, first.taskId, 'idempotent task id reused');
        assert.strictEqual(service.calls, 1, 'business method executed once');

        const [a, b] = await Promise.all([
            dispatchCall(server, makeRequest('increment', [], 'svc', 'req-3'), {
                idempotencyKey: 'concurrent-key',
                taskRegistry: tasks,
            }),
            dispatchCall(server, makeRequest('increment', [], 'svc', 'req-4'), {
                idempotencyKey: 'concurrent-key',
                taskRegistry: tasks,
            }),
        ]);
        assert.strictEqual(a.remoteReturned, 2, 'concurrent result a');
        assert.strictEqual(b.remoteReturned, 2, 'concurrent result b');
        assert.strictEqual(a.taskId, b.taskId, 'concurrent calls share task id');
        assert.strictEqual(service.calls, 2, 'concurrent duplicate executed once');

        const slowPending = dispatchCall(server, makeRequest('slow', [5000], 'svc', 'req-slow'), {
            idempotencyKey: 'cancel-key',
            taskRegistry: tasks,
            metrics,
        });
        await wait(50);
        const running = await tasks.getByIdempotencyKey('cancel-key');
        assert.ok(running, 'running task found');
        assert.strictEqual(running!.status, 'running', 'task is running');
        const cancelled = await tasks.cancel(running!.taskId);
        assert.strictEqual(cancelled.status, 'cancelled', 'task cancelled');
        const slowResponse = await slowPending;
        assert.strictEqual(slowResponse.isErr, true, 'cancelled call errors');
        assert.strictEqual(slowResponse.error?.code, QrpcErrorCode.CANCELLED, 'CANCELLED code');

        const snapshot = metrics.snapshot();
        const callKeys = Object.keys(snapshot.counters).filter(key => key.startsWith('qrpc_call_total'));
        assert.ok(callKeys.length > 0, 'call counter recorded');
        const errorKeys = Object.keys(snapshot.counters).filter(key => key.startsWith('qrpc_call_errors_total'));
        assert.ok(errorKeys.some(key => key.includes('code=1005')), 'cancelled error counter recorded');
        const durationKeys = Object.keys(snapshot.histograms).filter(key => key.startsWith('qrpc_call_duration_ms'));
        assert.ok(durationKeys.length > 0, 'duration histogram recorded');

        // Custom TaskStore/idGenerator abstraction.
        let customId = 0;
        const customTasks = new QrpcTaskRegistry({
            idGenerator: { next: () => `custom-${++customId}` },
        });
        const custom = await dispatchCall(server, makeRequest('increment', [], 'svc', 'req-custom'), {
            idempotencyKey: 'custom-key',
            taskRegistry: customTasks,
        });
        assert.strictEqual(custom.taskId, 'custom-1', 'custom task id generator used');
    }

    // 2. End-to-end over WebSocket with the built-in task service.
    {
        const wss = new WebSocketServer({ noServer: true });
        const httpServer = http.createServer();
        httpServer.on('upgrade', (req, socket, head) => {
            if ((req.url || '').startsWith('/rpc')) {
                wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
            } else {
                socket.destroy();
            }
        });

        const service = new TaskService();
        const server = new qRPCServer<TaskService>(service);
        const tasks = new QrpcTaskRegistry();
        const metrics = new QrpcMetricsRegistry();
        const registry = new QrpcServiceRegistry()
            .register('svc', server)
            .register(QRPC_TASK_SERVICE, new QrpcTaskService(tasks));

        const wsServer = new QrpcWsServer(registry, {
            wss,
            taskRegistry: tasks,
            metrics,
            pushTimeout: 2000,
        });

        await new Promise<void>(resolve => httpServer.listen(0, () => resolve()));
        const port = (httpServer.address() as any).port;
        const url = `ws://127.0.0.1:${port}/rpc`;

        const channel = new WebSocketChannel(url, {
            WebSocket: WebSocket as any,
            binaryType: 'uint8array',
            heartbeatInterval: 0,
        });
        const client = new QrpcClientFactory(channel, 'svc');

        try {
            const first = await client.callTask<number>('increment', [], { idempotencyKey: 'ws-idem' });
            const second = await client.callTask<number>('increment', [], { idempotencyKey: 'ws-idem' });
            assert.strictEqual(first.data, 1, 'ws first result');
            assert.strictEqual(second.data, 1, 'ws idempotent replay');
            assert.strictEqual(first.taskId, second.taskId, 'ws task id reused');
            assert.strictEqual(service.calls, 1, 'ws business method executed once');

            const taskService = client.tasks();
            const task = await taskService.getByIdempotencyKey('ws-idem');
            assert.strictEqual(task.status, 'succeeded', 'ws task succeeded');
            assert.strictEqual(task.result, 1, 'ws task result stored');

            const pending = client.callTask<string>('slow', [5000], { idempotencyKey: 'ws-cancel' });
            await wait(50);
            const running = await taskService.getByIdempotencyKey('ws-cancel');
            assert.strictEqual(running.status, 'running', 'ws slow task running');
            const cancelled = await taskService.cancel(running.taskId);
            assert.strictEqual(cancelled.status, 'cancelled', 'ws task cancelled');
            await assert.rejects(
                () => pending,
                (e: any) => e instanceof Error && (e as any).code === QrpcErrorCode.CANCELLED,
                'ws cancelled call rejects',
            );

            const snapshot = metrics.snapshot();
            assert.ok(
                Object.keys(snapshot.counters).some(key => key.startsWith('qrpc_connections_total')),
                'ws connection metric recorded',
            );
            assert.ok(
                Object.keys(snapshot.counters).some(key => key.startsWith('qrpc_call_total')),
                'ws call metric recorded',
            );

            const stats = wsServer.getStats();
            assert.strictEqual(stats.connections, 1, 'ws connection stats');
        } finally {
            channel.close();
            await new Promise<void>(resolve => wsServer.close(() => resolve()));
            wss.close();
            await new Promise<void>(resolve => httpServer.close(() => resolve()));
        }
    }

    console.log('all task and metrics tests passed');
};

main().catch(e => {
    console.error(e);
    process.exit(1);
});
