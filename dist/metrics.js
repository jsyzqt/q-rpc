"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.QrpcMetricsRegistry = exports.emitQrpcMetric = exports.QrpcMetricName = void 0;
exports.QrpcMetricName = {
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
};
const MAX_LABEL_LENGTH = 128;
const TASK_ID_LABEL = /(task[-_]?id|request[-_]?id)/i;
const SAFE_LABEL_KEY = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const normalizeLabelValue = (value) => {
    const text = String(value !== null && value !== void 0 ? value : '');
    if (text.length <= MAX_LABEL_LENGTH) {
        return text;
    }
    return `${text.slice(0, MAX_LABEL_LENGTH)}…`;
};
const normalizeLabels = (labels) => {
    if (!labels) {
        return undefined;
    }
    const out = {};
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
/** Emit a metric safely; sync exceptions and async rejections are isolated. */
const emitQrpcMetric = (metrics, event) => {
    if (!(metrics === null || metrics === void 0 ? void 0 : metrics.onMetric)) {
        return;
    }
    try {
        const result = metrics.onMetric(event);
        if (result && typeof result.then === 'function') {
            result.then(undefined, () => undefined);
        }
    }
    catch (e) {
        // Observation must never change business behavior.
    }
};
exports.emitQrpcMetric = emitQrpcMetric;
/**
 * Dependency-free in-process metrics registry. Suitable for tests, local
 * monitoring and as a base for a Prometheus/OpenTelemetry adapter.
 */
class QrpcMetricsRegistry {
    constructor(options = {}) {
        var _a, _b;
        this.counters = new Map();
        this.gauges = new Map();
        this.histogramValues = new Map();
        this.seriesKeys = new Set();
        this.maxSeries = (_a = options.maxSeries) !== null && _a !== void 0 ? _a : 1000;
        this.maxSamplesPerSeries = (_b = options.maxSamplesPerSeries) !== null && _b !== void 0 ? _b : 1000;
    }
    resolveKey(name, labels) {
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
    onMetric(event) {
        var _a, _b;
        if (!event || !Number.isFinite(event.value)) {
            return;
        }
        const key = this.resolveKey(event.name, event.labels);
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