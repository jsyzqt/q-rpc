# q-rpc

Lightweight RPC for TypeScript/JavaScript. A client calls methods on a remote
service object through a pluggable channel; JSON and raw binary data
(`ArrayBuffer`, typed arrays / `Buffer`, `Blob` / `File`) travel transparently in
**both directions**.

Works in modern browsers and Node 18+ (relies on the global Fetch API,
`FormData`, `Blob` and `Response`).

## Install

```bash
npm install @jsyzqt/q-rpc
```

Both CommonJS (`require`) and ESM (`import`) builds are provided. In Node.js,
the ESM root and `/server` entries re-export the same CJS runtime instance, so
mixing ESM/CJS entry points in one process shares AsyncLocalStorage, context
symbols and `QrpcError` classes. Browser `/client` and `/protocol` remain
independently bundled.

## Entry points

Use subpath imports so a browser bundle never pulls in server-only dependencies:

| import | scope |
| --- | --- |
| `@jsyzqt/q-rpc/client` | client factory, `FetchChannel`, `WebSocketChannel`, legacy channels |
| `@jsyzqt/q-rpc/server` | `qRPCServer`, registry, HTTP / WebSocket server transports |
| `@jsyzqt/q-rpc/protocol` | message types, binary codec, frame codec |
| `@jsyzqt/q-rpc` | legacy root entry (everything; Node.js only) |

```ts
import { clientFactory, FetchChannel } from '@jsyzqt/q-rpc/client';
import { qRPCServer, QrpcParser } from '@jsyzqt/q-rpc/server';
```

## Transports

The transport is chosen, not hard-coded. Client transports implement
`QrpcClientTransport` and server transports implement `QrpcServerTransport`, and
both support the same JSON + bidirectional binary semantics.

| transport   | client            | server              | persistent | server push |
| ----------- | ----------------- | ------------------- | ---------- | ----------- |
| `http`      | `FetchChannel`    | `HttpServerTransport` | no       | no          |
| `websocket` | `WebSocketChannel`| `QrpcWsServer`      | yes        | yes         |

Pick one with the factories, or construct the classes directly:

```ts
import { createClientTransport, createServerTransport } from '@jsyzqt/q-rpc';

const channel = createClientTransport({ type: 'websocket', url: 'ws://localhost:3000/rpc' });
const transport = createServerTransport(server, { type: 'http' });
```

`transport.supportsServerPush` tells you whether the chosen transport can receive
server push.

## Server

Register a plain class as a service and mount the middleware. `QrpcParser.rpc`
handles both `application/json` and `multipart/form-data` requests, and encodes
binary return values as `multipart/form-data`:

```ts
import express from 'express';
import { qRPCServer, QrpcParser } from '@jsyzqt/q-rpc/server';

class MathService {
    add(a: number, b: number) {
        return a + b;
    }

    // binary arguments are received as Node Buffers
    echoBytes(data: Buffer) {
        return data;
    }

    makeBytes() {
        return Buffer.from([1, 2, 3, 4]);
    }

    // not reachable remotely when `methods` is provided
    internalHelper() {
        return 'internal';
    }
}

const app = express();
const server = new qRPCServer(new MathService(), {
    // Optional allowlist: omit to expose every instance/prototype method.
    methods: ['add', 'echoBytes', 'makeBytes'],
});

app.post('/rpc', QrpcParser.rpc(server));

app.listen(3000);
```

## Client

Use `FetchChannel`. It automatically switches to `multipart/form-data` when
arguments contain binary data, and decodes multipart responses back into JS
values. Inside a browser, binary values come back as `Blob` / `File`; in Node the
same is true (Node 18+) unless your channel normalizes them.

```ts
import { clientFactory, FetchChannel } from '@jsyzqt/q-rpc/client';

const client = new clientFactory(new FetchChannel('http://localhost:3000/rpc'), 'default');
const rpc = client.load<any>();

await rpc.add(1, 2);                       // -> 3, plain JSON

const echoed = await rpc.echoBytes(new Blob([new Uint8Array([1, 2, 3])]));
new Uint8Array(await echoed.arrayBuffer()); // -> [1, 2, 3]

const made = await rpc.makeBytes();         // binary returned by the server
```

For stronger typing use `loadRemote<T>()`: methods are mapped to `Promise`-returning
functions and non-function properties are excluded.

```ts
import { Remote } from '@jsyzqt/q-rpc/client';

const typed: Remote<MathService> = client.loadRemote<MathService>();
const n: number = await typed.add(1, 2);
```

Binary values are restored to their original JS type (`Float32Array`, `Uint16Array`,
`ArrayBuffer`, `Buffer`, `Blob` / `File`, ...) when metadata is present.

`FetchChannel` options:

| option        | default          | description                                            |
| ------------- | ---------------- | ------------------------------------------------------ |
| `mode`        | `'auto'`         | `'auto'` \| `'json'` \| `'multipart'` request encoding |
| `credentials` | `'same-origin'`  | fetch credentials mode                                 |
| `headers`     | `{}`             | extra request headers                                  |
| `fetch`       | global `fetch`   | inject a fetch implementation                          |

## WebSocket transport

For persistent connections, multiplexing and (optionally) automatic
reconnection, use `WebSocketChannel` with `QrpcWsServer`. Binary data travels in
both directions using a compact binary frame (no base64 overhead).

Server (attaches to an existing HTTP server, or pass your own `WebSocketServer`
via `wss`):

```ts
import http from 'http';
import { qRPCServer, QrpcWsServer } from '@jsyzqt/q-rpc/server';

const server = new qRPCServer(new MathService());
const httpServer = http.createServer();

new QrpcWsServer(server, { server: httpServer, path: '/rpc', createContext: (socket, req) => ({ req }) });

httpServer.listen(3000);
```

Client:

```ts
import { clientFactory, WebSocketChannel } from '@jsyzqt/q-rpc/client';

const channel = new WebSocketChannel('ws://localhost:3000/rpc', {
    // Node 18 has no global WebSocket - pass the "ws" implementation.
    // Modern browsers can omit this.
    WebSocket: require('ws').WebSocket,
    autoReconnect: true,        // keep the connection alive
    reconnectInterval: 1000,    // ms between attempts
    maxReconnectAttempts: Infinity,
    requestTimeout: 30000,      // per-call timeout in ms (0 disables)
    binaryType: 'blob',         // 'blob' | 'arraybuffer' | 'uint8array'
});

const rpc = new clientFactory(channel, 'default').load<any>();
```

Auto-reconnect can also be toggled at runtime:

```ts
channel.setAutoReconnect(true);   // or false
channel.getAutoReconnect();
channel.close();                  // intentional disconnect
```

Semantics: all in-flight calls are rejected when the socket drops; auto-reconnect
only keeps the connection ready for subsequent calls (calls are not replayed, so
non-idempotent methods are never executed twice).

### Protocol v2 features

The WebSocket transport uses protocol v2 and additionally supports:

- `channel.notify(method, args?, additionID?)` — fire-and-forget notification.
- `channel.cancel(id, reason?)` — cooperative cancellation; resolves with the
  server's `cancel-ack` and rejects the local pending call.
- Server-to-client streams: `connection.openStream(meta?)` returns a writer, and
  the client consumes it with `channel.onStream(...)`.
- Heartbeats: `ping`/`pong` (configure with `heartbeatInterval` /
  `heartbeatTimeout`).
- Exponential reconnect backoff with jitter (`reconnectInterval` /
  `maxReconnectInterval`).
- `maxPending` and `maxBufferedBytes` bound in-flight calls and socket buffering.

```ts
// server
const [connection] = wsTransport.getConnections();
const stream = connection.openStream({ label: 'adc' });
await stream.write(new Float32Array([1, 2, 3]));
await stream.end();

// client
channel.onStream(stream => {
    stream.onData(chunk => console.log(chunk)); // Float32Array restored
    stream.onEnd(() => console.log('stream done'));
});
```

## Server push

Over WebSocket the server can invoke methods on the client (full duplex). Register
a local service on the client with `expose`, then call it from the server:

```ts
// client
const cf = new clientFactory(channel, 'default');
cf.expose({
    async notify(message: string) {
        console.log('server pushed:', message);
        return 'ack';
    },
});
```

> Pass `{ methods: ['notify'] }` as the second argument to `expose` to restrict
> which methods the server is allowed to invoke.

```ts
// server
const wsTransport = new QrpcWsServer(server, { server: httpServer, path: '/rpc' });

// to every connected client
const results = await wsTransport.broadcast('notify', ['hello']);

// to one connection
const [connection] = wsTransport.getConnections();
await connection.call('notify', ['direct']);
```

`QrpcConnection` also exposes `id`, `socket` and `context` (whatever
`createContext` returned). Push is not available on the HTTP transport; calling
`expose` on it throws, and `supportsServerPush` is `false`.

### Server notifications

For one-way data (no result expected), use `notify`:

```ts
const [connection] = wsTransport.getConnections();
await connection.notify('onDeviceEvent', [{ type: 'alarm', code: 7 }]);
await wsTransport.broadcastNotify('onDeviceEvent', [/* args */]);
```

Client `expose` handles both calls and notifications; notifications do not send a
result back, and the `methods` allowlist applies to both.

## Call context and authorization policy

By default the server accepts calls without per-request authorization (useful
for local/trusted deployments). For protected deployments configure a
`ServerPolicy` and `TaskPolicy` together. The server builds a trusted identity
snapshot per request, runs `beforeCall` before any task lookup/replay, and never
trusts client `meta.owner` or other client-supplied identity fields:

```ts
import { qRPCServer, QrpcWsServer, QrpcParser } from '@jsyzqt/q-rpc/server';

type Identity = { tenantId: string; userId: string };
const policy = {
    resolveContext: (input: { req: any }) => sessions.requireActive(input.req),
    async beforeCall(call: any) {
        await permissions.requireMethod(call.context, call.service, call.method, call.args);
    },
    async afterCall(call: any, outcome: any) {
        await audit.record(call.requestId, outcome);
    },
};
const taskPolicy = {
    getTaskScope: ({ context }: any) => `${context.tenantId}:${context.userId}`,
    getTaskResourceId: ({ args }: any) => args[0], // server-side validated resource id
    async authorizeTask(call: any, action: string, task: any) {
        await permissions.requireTask(call.context, action, task);
    },
};

const ws = new QrpcWsServer(registry, {
    server: httpServer,
    policy,
    taskPolicy,
    policyMode: 'required', // partial policy configuration fails at startup
    policyTimeoutMs: 5000,
});
```

HTTP uses the same policy through `HttpServerTransport` /
`QrpcParser.rpc(..., { policy, taskPolicy, policyMode: 'required' })`.
Custom dispatchers must provide `resolveRoute()` (or a route adapter) in
protected mode. Policy failures are sanitized before returning to callers and
structured logs can be wired with the `logger` option.

## Tasks and idempotency

`QrpcTaskRegistry` provides at-least-once execution with idempotent replay. The
built-in task service is exposed under `QRPC_TASK_SERVICE`:

```ts
import {
    qRPCServer, QrpcServiceRegistry, QrpcTaskRegistry, QrpcTaskService,
    InMemoryTaskStore, QRPC_TASK_SERVICE,
} from '@jsyzqt/q-rpc/server';

const tasks = new QrpcTaskRegistry(); // or { store, idGenerator } for multi-instance
const registry = new QrpcServiceRegistry()
    .register('math', new qRPCServer(new MathService()))
    .register(QRPC_TASK_SERVICE, new QrpcTaskService(tasks));

const transport = new QrpcWsServer(registry, {
    server: httpServer,
    taskRegistry: tasks, // enables idempotency/task semantics
});
```

```ts
const { taskId, data } = await client.callTask('calibrate', [params], {
    idempotencyKey: 'calibration-42',
});

const task = await client.tasks().getByIdempotencyKey('calibration-42');
await client.tasks().cancel(task.taskId);
```

With a configured `ServerPolicy`/`TaskPolicy` (protected mode), task storage
is scoped by the server-derived scope and idempotency lookups include the
original service and method:

```ts
const tasks = new QrpcTaskRegistry({
    // InMemoryTaskStore implements both the legacy and scoped store contracts.
    scopedStore: new InMemoryTaskStore(),
});

const registry = new QrpcServiceRegistry()
    .register('math', new qRPCServer(new MathService()))
    .register(QRPC_TASK_SERVICE, new QrpcTaskService(tasks));

const transport = new QrpcWsServer(registry, {
    server: httpServer,
    taskRegistry: tasks,
    policy,
    taskPolicy,
    policyMode: 'required',
});

// Protected query: service + method + idempotency key.
const task = await client.tasks().getByIdempotencyKey('math', 'calibrate', 'calibration-42');
```

- `QrpcTaskStore` and `QrpcTaskIdGenerator` are pluggable for multi-instance
  deployments (for example a Redis-backed store plus a shared id generator).
  The built-in `InMemoryTaskStore` is single-process only.
- In protected mode `QrpcScopedTaskStore` stores tasks under `[scope, taskId]`
  and idempotency entries under `[scope, service, method, key]`; `begin` is
  atomic and updates use optimistic version/status checks. Cross-scope records
  are reported as `TASK_NOT_FOUND`. Idempotency cleanup must be conditional:
  pass `expectedTaskId` to `releaseIdempotency` and atomically delete the index
  only when it still points to that task; external stores should implement the
  same compare-and-delete semantics. `InMemoryTaskStore.delete(oldTaskId)` also
  checks ownership so deleting a stale legacy task cannot remove a newer
  lifecycle's reused key.
- The built-in task service returns a sanitized `QrpcTaskView`; internal
  scope, digest, version, owner and unfiltered `meta` fields are not returned.
- Querying by idempotency key with one argument is supported for compatibility.
  In protected mode it is only accepted when the key is unique in the caller's
  scope; otherwise provide `service`, `method` and `key` explicitly, or an
  ambiguity error is returned.
- Cancellation is cooperative: business methods read
  `getRpcCallContext()?.signal` and abort cleanly.
- Task records retain their terminal result for `taskTtlMs` so retries can
  replay without executing the method again.

**Task lifecycle and cancellation:**

- Retention options are independent: `resultRetentionMs` controls when the
  result/error body is deleted and reads/replays return `TASK_EXPIRED`, while
  `idempotencyRetentionMs` controls when the dedup index is released
  (`idempotencyRetentionMs >= resultRetentionMs`). `taskTtlMs` maps to both for
  compatibility. `executionTimeoutMs` asks for cooperative stop and keeps the
  task pending until the executor reports a real outcome.
- `cancel()` / `requestCancel()` distinguish request, confirmation and final
  result: a running task enters `cancelling`, duplicate cancels are idempotent,
  and only an executor-confirmed result reaches `cancelled` / `succeeded` /
  `failed`. A real success is never overwritten by a late cancel.
- Business executors report an unconfirmable device/operation outcome by
  throwing `QrpcTaskUnknownError` (code `TASK_STATE_UNKNOWN`). The task remains
  `unknown` with its operation record and idempotency protection until
  reconciled (`QrpcTaskRegistry.resolveUnknownScoped` / `resolveUnknown`).
- `QrpcTaskStatus` now includes `cancelling` and `unknown`, and
  `QrpcCancelStatus` includes `cancelling`. WebSocket clients advertise the
  `cancel-cancelling` capability; legacy clients receive `running` instead of
  `cancelling` and still receive the final result.

**Migration notes:** existing unscoped task records are not automatically
assigned to a protected scope; reconcile or export them offline before switching
a deployment to protected mode. Protected mode never trusts client
`meta.owner` and rejects client-chosen task IDs that do not already exist in the
caller's scope. Same-scope idempotency-key reuse with different parameters or a
different route returns `IDEMPOTENCY_CONFLICT` (HTTP 409). Clients/tests that
asserted an immediate `cancelled` status before the executor stopped must now
observe `cancelling` until confirmation. The scoped store keeps expired task
tombstones for consistent `TASK_EXPIRED` responses while deleting result bodies
and releasing idempotency entries independently.

Example legacy-store migration (run only after draining/reconciling in-flight
tasks; use a new index prefix/version for the scoped store):

```ts
// 1. Export old unscoped records and map them using trusted business data only.
for (const legacy of legacyRecords) {
    const trusted = await businessDb.lookupOwnership(legacy.taskId);
    if (!trusted) continue; // leave for offline reconciliation, never auto-assign
    const mapped = { ...legacy, service: trusted.service, method: trusted.method,
                     resourceId: trusted.resourceId };
    // 2. Write into the new scoped index with a versioned digest.
    await scopedStore.begin(trusted.scope, mapped, await computeTaskDigest(mapped.args ?? []));
}
// 3. Only after verification, switch transports to policyMode: 'required' + taskPolicy.
```


```ts
import { getRpcCallContext } from '@jsyzqt/q-rpc/server';

const { requestId, taskId, signal, meta } = getRpcCallContext()!;
```

## Metrics

`dispatchCall` emits counter/histogram events when a metrics sink is configured:

```ts
import { QrpcMetricsRegistry } from '@jsyzqt/q-rpc/server';

const metrics = new QrpcMetricsRegistry({ maxSeries: 1000, maxSamplesPerSeries: 1000 });
new QrpcWsServer(registry, { server: httpServer, metrics });

console.log(metrics.snapshot());
```

Events include `qrpc_call_total`, `qrpc_call_duration_ms`,
`qrpc_call_errors_total`, `qrpc_connections_total` and `qrpc_connections`, plus
overload/notify/stream/audit/task-quota counters. Unknown or blocked routes are
coalesced into fixed `unknown` labels; task/request ids are redacted and never
become labels; excess label combinations are merged into an overflow bucket.
`onMetric` sync/async failures are isolated from business results. Implement
`QrpcMetrics` to forward them to Prometheus/OpenTelemetry;
`QrpcWsServer.getStats()` and `WebSocketChannel.getStats()` expose live gauges.

## Resource limits and observability

`QrpcWsServer` supports bounded inbound queues, stream limits and safe logs:

```ts
new QrpcWsServer(registry, {
    server: httpServer,
    maxConcurrentCalls: 32,
    maxProcessConcurrentCalls: 1024,
    maxQueuedCalls: 64,
    maxQueuedBytes: 4 * 1024 * 1024,
    maxProcessQueuedCalls: 512,
    maxProcessQueuedBytes: 16 * 1024 * 1024,
    maxStreamsPerConnection: 16,
    maxProcessStreams: 256,
    maxStreamBufferedBytes: 1024 * 1024,
    streamIdleTimeoutMs: 30000,
    logger: event => console.warn(event.level, event.message, event.fields),
});
```

Over-limit calls return `OVERLOADED`; over-limit notifications are dropped and
counted (`qrpc_notify_rejected_total`); streams are ended/released on buffer or
idle overflow. Task registries bound records, total/single result bytes and
waiters (`maxTaskRecords`, `maxTotalResultBytes`, `maxSingleResultBytes`,
`maxWaiters`). Audit hooks use a bounded queue (`maxAuditQueue`) with timeout;
audit failures/drops are counted and logged without re-executing operations.
Responses and logger events redact tokens, cookies, authorization headers,
stacks and binary bodies.

## Errors

Remote, transport and protocol failures are surfaced as `QrpcError` with `code`,
`origin` (`local` / `remote` / `transport` / `protocol`), `requestId` and an
optional `data` payload.

```ts
import { QrpcError, QrpcErrorCode } from '@jsyzqt/q-rpc/client';

try {
    await rpc.readPH();
} catch (e) {
    if (e instanceof QrpcError) {
        console.log(e.code, e.origin, e.requestId, e.message);
        if (e.code === QrpcErrorCode.TIMEOUT) {
            // the operation may still be running on the server
        }
    }
}
```

`QrpcErrorCode` ranges:

| range | meaning |
| --- | --- |
| 1xxx | protocol / request / method |
| 2xxx | authentication / authorization |
| 3xxx | connection / timeout / availability |
| 4xxx | codec / framing / payload |
| 5xxx+ | business / internal |

The HTTP transport maps codes to HTTP status codes (for example 404 for a
missing method/service, 401/403 for auth, 504 for timeout) while still returning
the structured error body, so clients keep the full error details.

## Notes

- `ClientChannel.AxoisChannel` is kept for backwards compatibility; it supports
  multipart **requests** but cannot decode multipart responses. Use
  `FetchChannel` when the server may return binary data.
- `ClientChannel.dummyChannel` / `DummyProtocol` provide an in-memory channel for
  testing or direct calls.

## Development

```bash
npm run build   # tsc -> dist
npm test        # typecheck + all src/test/*.test.ts suites
npm pack        # verify packaged ESM/CJS/browser entry points
```
