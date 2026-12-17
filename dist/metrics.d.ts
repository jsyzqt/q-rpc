export type QrpcMetricType = 'counter' | 'histogram' | 'gauge';
export interface QrpcMetricEvent {
    name: string;
    type: QrpcMetricType;
    value: number;
    labels?: Record<string, string>;
    timestamp: number;
}
/** Minimal metrics sink; wire it to Prometheus/OpenTelemetry in the application. */
export interface QrpcMetrics {
    onMetric?(event: QrpcMetricEvent): void | Promise<void>;
}
export declare const QrpcMetricName: {
    readonly CALL_TOTAL: 'qrpc_call_total';
    readonly CALL_DURATION_MS: 'qrpc_call_duration_ms';
    readonly CALL_ERRORS_TOTAL: 'qrpc_call_errors_total';
    readonly CONNECTIONS_TOTAL: 'qrpc_connections_total';
    readonly CONNECTIONS: 'qrpc_connections';
    readonly INFLIGHT_CALLS: 'qrpc_inflight_calls';
    readonly PENDING_CALLS: 'qrpc_pending_calls';
    readonly TASKS: 'qrpc_tasks';
    readonly OVERLOADED_REJECTED_TOTAL: 'qrpc_overloaded_rejected_total';
    readonly NOTIFY_REJECTED_TOTAL: 'qrpc_notify_rejected_total';
    readonly STREAM_REJECTED_TOTAL: 'qrpc_stream_rejected_total';
    readonly AUDIT_DROPPED_TOTAL: 'qrpc_audit_dropped_total';
    readonly AUDIT_FAILURES_TOTAL: 'qrpc_audit_failures_total';
    readonly TASK_QUOTA_REJECTED_TOTAL: 'qrpc_task_quota_rejected_total';
};
interface HistogramSnapshot {
    count: number;
    min: number;
    max: number;
    sum: number;
    avg: number;
    p50: number;
    p95: number;
    p99: number;
}
export interface QrpcMetricsSnapshot {
    counters: Record<string, number>;
    gauges: Record<string, number>;
    histograms: Record<string, HistogramSnapshot>;
}
export interface QrpcMetricsRegistryOptions {
    /** Maximum number of distinct label series; excess labels use an overflow bucket. */
    maxSeries?: number;
    /** Maximum histogram samples retained per series. */
    maxSamplesPerSeries?: number;
}
/** Emit a metric safely; sync exceptions and async rejections are isolated. */
export declare const emitQrpcMetric: (metrics: QrpcMetrics | undefined, event: QrpcMetricEvent) => void;
/**
 * Dependency-free in-process metrics registry. Suitable for tests, local
 * monitoring and as a base for a Prometheus/OpenTelemetry adapter.
 */
export declare class QrpcMetricsRegistry implements QrpcMetrics {
    private readonly counters;
    private readonly gauges;
    private readonly histogramValues;
    private readonly seriesKeys;
    private readonly maxSeries;
    private readonly maxSamplesPerSeries;
    constructor(options?: QrpcMetricsRegistryOptions);
    private resolveKey;
    onMetric(event: QrpcMetricEvent): void;
    snapshot(): QrpcMetricsSnapshot;
}
export {};
//# sourceMappingURL=metrics.d.ts.map