"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.QrpcMetricsRegistry = exports.QrpcMetricName = void 0;
exports.QrpcMetricName = {
    CALL_TOTAL: 'qrpc_call_total',
    CALL_DURATION_MS: 'qrpc_call_duration_ms',
    CALL_ERRORS_TOTAL: 'qrpc_call_errors_total',
    CONNECTIONS_TOTAL: 'qrpc_connections_total',
    CONNECTIONS: 'qrpc_connections',
    INFLIGHT_CALLS: 'qrpc_inflight_calls',
    PENDING_CALLS: 'qrpc_pending_calls',
    TASKS: 'qrpc_tasks',
};
const metricKey = (name, labels) => {
    if (!labels) {
        return name;
    }
    const parts = Object.keys(labels)
        .sort()
        .map(key => `${key}=${labels[key]}`);
    return parts.length > 0 ? `${name}{${parts.join(',')}}` : name;
};
const percentile = (sorted, p) => {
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
class QrpcMetricsRegistry {
    constructor() {
        this.counters = new Map();
        this.gauges = new Map();
        this.histogramValues = new Map();
    }
    onMetric(event) {
        var _a, _b;
        const key = metricKey(event.name, event.labels);
        switch (event.type) {
            case 'counter':
                this.counters.set(key, ((_a = this.counters.get(key)) !== null && _a !== void 0 ? _a : 0) + event.value);
                return;
            case 'gauge':
                this.gauges.set(key, event.value);
                return;
            case 'histogram': {
                const values = (_b = this.histogramValues.get(key)) !== null && _b !== void 0 ? _b : [];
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
    snapshot() {
        var _a, _b;
        const histograms = {};
        for (const [key, values] of this.histogramValues) {
            const sorted = [...values].sort((a, b) => a - b);
            const sum = sorted.reduce((acc, value) => acc + value, 0);
            histograms[key] = {
                count: sorted.length,
                min: (_a = sorted[0]) !== null && _a !== void 0 ? _a : 0,
                max: (_b = sorted[sorted.length - 1]) !== null && _b !== void 0 ? _b : 0,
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
exports.QrpcMetricsRegistry = QrpcMetricsRegistry;
//# sourceMappingURL=metrics.js.map