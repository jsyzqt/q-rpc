# TODO

> 记录日期：2026-12-14
> 分支：`dev-261128`

## 已完成（Phase 1，供对照）

- [x] 结构化调用上下文：`QrpcCallContext` / `getRpcCallContext()`
- [x] `QrpcTaskStore` / `InMemoryTaskStore` / `QrpcTaskIdGenerator`
- [x] `QrpcTaskRegistry`：at-least-once + 幂等重放 + 协作取消 + TTL
- [x] 内置任务服务 `QRPC_TASK_SERVICE`（`QrpcTaskService`）
- [x] 客户端 `callTask` / `tasks()` / 每调用 `QrpcSendOptions`
- [x] `QrpcMetrics` hooks + `QrpcMetricsRegistry`
- [x] 调用计数、延迟、错误分类、连接数指标；`getStats()`
- [x] 服务端 → 客户端单向 `notify`（`QrpcConnection.notify` / `QrpcWsServer.notify` / `broadcastNotify`）

## 尚未包含

### 任务生命周期（第七项）

- [ ] 外部 `QrpcTaskStore` 实现（Redis / 数据库），用于多实例共享任务记录与幂等去重。
- [ ] 外部 `QrpcTaskIdGenerator` 实现（Redis INCR / 统一 UUID 服务），保证多实例 `taskId` 全局唯一。
- [ ] 多实例任务路由：任务查询/取消需要路由到执行实例，或完全读取共享存储。
- [ ] 任务事件订阅（创建/完成/失败/取消/过期）与任务状态推送（可结合 `notify` / `stream`）。
- [ ] 任务列表/分页查询、任务审计日志。
- [ ] 任务归属与权限的完整策略（owner 已预留，鉴权接入待业务实现）。

### 指标与可观测性（第八项）

- [ ] Prometheus 适配器（`QrpcMetrics` → `prom-client`）。
- [ ] OpenTelemetry 适配器（指标 + trace）。
- [ ] 分布式追踪：`traceparent` 透传、每次 dispatch 的 span、`taskId` 关联。
- [ ] 结构化日志、采样策略、错误数据脱敏。
- [ ] 更细粒度资源指标：每连接队列、任务存储大小、背压水位等。

### 多实例连接路由（补充日期：2026-12-15）

- [ ] 共享连接注册表：`connectionId → 实例地址`，支持注册、续约、清理与查询。
- [ ] 反向调用/推送/流的跨实例路由：本地直连，远程通过消息总线转发（Redis Pub/Sub、NATS 等）。
- [ ] 跨实例广播：`broadcast` / `broadcastNotify` 覆盖所有实例上的连接。
- [ ] 断线/重连后的连接归属迁移与在途推送处理。
- [ ] 路由层鉴权、租户隔离与限流。

### 其他遗留

- [ ] TCP / 串口 / IPC / MQTT 核心传输（当前仅有 `test/` 下的本地演示）。
- [ ] `np` 开发依赖漏洞（12 项；受 Node 18 限制，需升级 Node 或移除 `np`）。
- [ ] `AxoisChannel` 解码 multipart 响应（设计限制，建议统一使用 `FetchChannel`）。
- [ ] `src/remote.ts` 中注释掉的历史实现清理。
