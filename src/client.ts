// Browser-friendly client entry point. Must not import server transports.
export { Qrpclient, QrpcClientFactory, QrpcClientFactory as clientFactory } from './local';
export type { Remote } from './local';

export { QrpcError, QrpcErrorCode } from './errors';
export type { QrpcErrorInfo, QrpcErrorOptions, QrpcErrorOrigin } from './errors';

export { QrpcTaskRegistry, QrpcTaskService, InMemoryTaskStore, SequentialTaskIdGenerator, QRPC_TASK_SERVICE, QrpcTaskUnknownError } from './tasks';
export type {
    QrpcTaskBeginResult,
    QrpcTaskCancelResult,
    QrpcTaskDigest,
    QrpcTaskIdGenerator,
    QrpcTaskIdempotencyMatch,
    QrpcTaskRecord,
    QrpcTaskRegistryOptions,
    QrpcTaskReservation,
    QrpcTaskStatus,
    QrpcTaskStore,
    QrpcTaskUnknownResolution,
    QrpcTaskUpdateCondition,
    QrpcTaskView,
    QrpcScopedTaskBeginResult,
    QrpcScopedTaskBeginStatus,
    QrpcScopedTaskStore,
} from './tasks';
export { QrpcMetricsRegistry } from './metrics';
export type { QrpcMetricEvent, QrpcMetrics, QrpcMetricsRegistryOptions, QrpcMetricType, QrpcMetricsSnapshot } from './metrics';
export type { QrpcSendOptions } from './interfaces';

export type {
    QrpcChannel,
    QrpcClientTransport,
    QrpcPushHandler,
    QrpcTransportType,
    QrpcMessage,
    QrpcCallMessage,
    QrpcResultMessage,
    rpcCallback,
    rpcLocal,
    rpcRequest,
    rpcResponse,
} from './interfaces';

export { FetchChannel } from './local-channel/fetch';
export type {
    FetchChannelOptions,
    QrpcAbortSignal,
    QrpcFetch,
    QrpcFetchInit,
    QrpcFormData,
    QrpcResponse,
    QrpcResponseHeaders,
} from './local-channel/fetch';

export { WebSocketChannel } from './local-channel/websocket';
export type { WebSocketChannelOptions, WebSocketLike, WebSocketConstructor } from './local-channel/websocket';

export { AxoisChannel, dummyChannel } from './local-channel/http';
export { DummyProtocol } from './local-channel/dummyProtocol';

export { createClientTransport } from './transport-client';
export type {
    ClientTransportOptions,
    HttpClientTransportOptions,
    WebSocketClientTransportOptions,
} from './transport-client';
