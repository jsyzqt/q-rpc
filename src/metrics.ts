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
    onMetric?(event: QrpcMetricEvent): void;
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
} as const;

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

const percentile = (sorted: number[], p: number): number => {
    if (sorted.length === 0) {
        return 0;
    }
    const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
    return sorted[index];
};

/**
 * Dependency-free in-process metrics registry. Suitable for tests, local
 * monitoring and as a base for a Prometheus/OpenTelemetry adapter.
 */
export class QrpcMetricsRegistry implements QrpcMetrics {
    private readonly counters = new Map<string, number>();
    private readonly gauges = new Map<string, number>();
    private readonly histogramValues = new Map<string, number[]>();

    public onMetric(event: QrpcMetricEvent): void {
        const key = metricKey(event.name, event.labels);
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
                if (values.length > 10000) {
                    values.shift();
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
