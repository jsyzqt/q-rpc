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

export const QrpcMetricName = {
    CALL_TOTAL: 'qrpc_call_total',
    CALL_DURATION_MS: 'qrpc_call_duration_ms',
    CALL_ERRORS_TOTAL: 'qrpc_call_errors_total',
    CONNECTIONS_TOTAL: 'qrpc_connections_total',
    CONNECTIONS: 'qrpc_connections',
    INFLIGHT_CALLS: 'qrpc_inflight_calls',
    PENDING_CALLS: 'qrpc_pending_calls',
    TASKS: 'qrpc_tasks',
    OVERLOADED_REJECTED_TOTAL: 'qrpc_overloaded_rejected_total',
    NOTIFY_REJECTED_TOTAL: 'qrpc_notify_rejected_total',
    STREAM_REJECTED_TOTAL: 'qrpc_stream_rejected_total',
    AUDIT_DROPPED_TOTAL: 'qrpc_audit_dropped_total',
    AUDIT_FAILURES_TOTAL: 'qrpc_audit_failures_total',
    TASK_QUOTA_REJECTED_TOTAL: 'qrpc_task_quota_rejected_total',
} as const;

const MAX_LABEL_LENGTH = 128;
const TASK_ID_LABEL = /(task[-_]?id|request[-_]?id)/i;
const SAFE_LABEL_KEY = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

const normalizeLabelValue = (value: any): string => {
    const text = String(value ?? '');
    if (text.length <= MAX_LABEL_LENGTH) {
        return text;
    }
    return `${text.slice(0, MAX_LABEL_LENGTH)}…`;
};

const normalizeLabels = (labels?: Record<string, string>): Record<string, string> | undefined => {
    if (!labels) {
        return undefined;
    }
    const out: Record<string, string> = {};
    for (const key of Object.keys(labels).sort()) {
        if (!SAFE_LABEL_KEY.test(key)) {
            continue;
        }
        // Never allow task/request ids to become metric labels.
        if (TASK_ID_LABEL.test(key)) {
            out[key] = 'redacted';
            continue;
        }
        out[key] = normalizeLabelValue(labels[key]);
    }
    return Object.keys(out).length > 0 ? out : undefined;
};

const metricKey = (name: string, labels?: Record<string, string>): string => {
    if (!labels) {
        return name;
    }
    const parts = Object.keys(labels)
        .sort()
        .map(key => `${key}=${labels[key]}`);
    return parts.length > 0 ? `${name}{${parts.join(',')}}` : name;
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

const percentile = (sorted: number[], p: number): number => {
    if (sorted.length === 0) {
        return 0;
    }
    const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
    return sorted[index];
};

/** Emit a metric safely; sync exceptions and async rejections are isolated. */
export const emitQrpcMetric = (
    metrics: QrpcMetrics | undefined,
    event: QrpcMetricEvent,
): void => {
    if (!metrics?.onMetric) {
        return;
    }
    try {
        const result: any = metrics.onMetric(event);
        if (result && typeof result.then === 'function') {
            result.then(undefined, () => undefined);
        }
    } catch (e) {
        // Observation must never change business behavior.
    }
};

/**
 * Dependency-free in-process metrics registry. Suitable for tests, local
 * monitoring and as a base for a Prometheus/OpenTelemetry adapter.
 */
export class QrpcMetricsRegistry implements QrpcMetrics {
    private readonly counters = new Map<string, number>();
    private readonly gauges = new Map<string, number>();
    private readonly histogramValues = new Map<string, number[]>();
    private readonly seriesKeys = new Set<string>();
    private readonly maxSeries: number;
    private readonly maxSamplesPerSeries: number;

    constructor(options: QrpcMetricsRegistryOptions = {}) {
        this.maxSeries = options.maxSeries ?? 1000;
        this.maxSamplesPerSeries = options.maxSamplesPerSeries ?? 1000;
    }

    private resolveKey(name: string, labels?: Record<string, string>): string {
        const normalized = normalizeLabels(labels);
        const key = metricKey(name, normalized);
        if (this.seriesKeys.has(key) || this.maxSeries <= 0) {
            return key;
        }
        if (this.seriesKeys.size >= this.maxSeries) {
            return metricKey(name, { overflow: 'true' });
        }
        this.seriesKeys.add(key);
        return key;
    }

    public onMetric(event: QrpcMetricEvent): void {
        if (!event || !Number.isFinite(event.value)) {
            return;
        }
        const key = this.resolveKey(event.name, event.labels);
        switch (event.type) {
            case 'counter':
                this.counters.set(key, (this.counters.get(key) ?? 0) + event.value);
                return;
            case 'gauge':
                this.gauges.set(key, event.value);
                return;
            case 'histogram': {
                const values = this.histogramValues.get(key) ?? [];
                values.push(event.value);
                // Bound memory for long-running processes.
                const limit = Math.max(1, this.maxSamplesPerSeries);
                if (values.length > limit) {
                    values.splice(0, values.length - limit);
                }
                this.histogramValues.set(key, values);
                return;
            }
            default:
                return;
        }
    }

    public snapshot(): QrpcMetricsSnapshot {
        const histograms: Record<string, HistogramSnapshot> = {};
        for (const [key, values] of this.histogramValues) {
            const sorted = [...values].sort((a, b) => a - b);
            const sum = sorted.reduce((acc, value) => acc + value, 0);
            histograms[key] = {
                count: sorted.length,
                min: sorted[0] ?? 0,
                max: sorted[sorted.length - 1] ?? 0,
                sum,
                avg: sorted.length > 0 ? sum / sorted.length : 0,
                p50: percentile(sorted, 50),
                p95: percentile(sorted, 95),
                p99: percentile(sorted, 99),
            };
        }
        return {
            counters: Object.fromEntries(this.counters),
            gauges: Object.fromEntries(this.gauges),
            histograms,
        };
    }
}
