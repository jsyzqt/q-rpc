# TODO

> 更新日期：2026-12-17
> 分支：`phase2a-pr03-task-lifecycle`（PR04 将叠加在其上）

## 已完成（Phase 1，供对照）

- [x] 结构化调用上下文：`QrpcCallContext` / `getRpcCallContext()`
- [x] `QrpcTaskStore` / `InMemoryTaskStore` / `QrpcTaskIdGenerator`
- [x] `QrpcTaskRegistry`：at-least-once + 幂等重放 + 协作取消 + TTL
- [x] 内置任务服务 `QRPC_TASK_SERVICE`（`QrpcTaskService`）
- [x] 客户端 `callTask` / `tasks()` / 每调用 `QrpcSendOptions`
- [x] `QrpcMetrics` hooks + `QrpcMetricsRegistry`
- [x] 调用计数、延迟、错误分类、连接数指标；`getStats()`
- [x] 服务端 → 客户端单向 `notify`（`QrpcConnection.notify` / `QrpcWsServer.notify` / `broadcastNotify`）

## 已完成（Phase 2A，PR01–PR04）

### PR01 · 可信上下文与策略

- [x] `ServerPolicy` / `TaskPolicy` / 受保护模式配置校验 / 启动失败检查
- [x] 无副作用路由解析 `resolveRoute`（规范服务名、默认服务、白名单、自定义适配器 fail-closed）
- [x] HTTP / WS 每次请求运行 `resolveContext`，上下文不可变快照与旧 `user` 映射
- [x] 分发顺序：校验 → 路由 → 上下文 → `beforeCall` → 任务/执行 → `afterCall` → metrics
- [x] Hook 超时、异常隔离、策略拒绝错误脱敏、metrics 异常隔离
- [x] WS 重复 request id 拒绝；隐藏内置任务服务内部方法；移除客户端 `meta.owner` 身份兜底
- [x] A 组策略与上下文回归测试

### PR02 · 任务隔离与幂等

- [x] 作用域存储 `QrpcScopedTaskStore`：`[scope, taskId]` / `[scope, service, method, key]`
- [x] 原子 `begin`、版本/状态条件更新、独立摘要存储、容量预留接口
- [x] 参数摘要规范化（版本 1，SHA-256，二进制类型/字节/Map/Set/对象键序/占位符）
- [x] 全路径任务授权：创建、重放、查询、按键查询、等待、取消、结果交付前复核
- [x] 可信 `scope` / `resourceId`；跨作用域返回 `TASK_NOT_FOUND`
- [x] `taskId` 绑定服务/方法；禁止客户端创建不存在的任务 ID；嵌套任务拒绝
- [x] `IDEMPOTENCY_CONFLICT`（1010）；任务服务脱敏 `QrpcTaskView`
- [x] B 组任务隔离/并发/二进制冲突测试

### PR03 · 生命周期与取消

- [x] `executionTimeoutMs` / `resultRetentionMs` / `idempotencyRetentionMs` 分离
- [x] 结果正文与幂等索引独立清理；tombstone 保证查询一致返回 `TASK_EXPIRED`
- [x] `cancelling` / `unknown` 状态；`QrpcTaskUnknownError` / `TASK_STATE_UNKNOWN`（1011）
- [x] `requestCancel()` / `requestCancelScoped()`：排队取消、运行中取消、重复取消幂等、CAS 终态
- [x] 成功结果不被迟到取消覆盖；仅凭 `signal.aborted` 不推断取消/失败
- [x] `unknown` 冻结自动重试并支持核对恢复（`resolveUnknownScoped` / `resolveUnknown`）
- [x] 请求等待信号与任务取消信号分离；断线只结束等待，不取消已启动任务
- [x] WS `cancel-cancelling` 能力协商：新版收到 `cancelling`，旧版降级 `running`
- [x] C 组可控时钟/阻塞执行器/取消竞态/断线/超时/`unknown` 测试

### PR04 · 容量、可观测性与发布

- [x] WS 调用/通知并发、进程并发、排队条数/字节数限制与队列回收
- [x] 任务记录数、总结果字节、单结果大小、等待者数限制与过期回收
- [x] Stream 活动数、进程流数、单流缓冲字节与空闲超时限制
- [x] Metrics 序列上限、溢出分组、样本上限、标签规范化、任务 ID 脱敏
- [x] 有界审计队列、Hook 失败/丢弃计数、响应与日志敏感信息脱敏
- [x] D 组资源上限/慢消费者/指标熔断/敏感日志测试
- [x] README 覆盖本地无身份示例、受保护多用户示例、任务/配额/迁移说明
- [x] `npm test`、`npm pack`，独立消费项目验证 CJS / ESM / 浏览器构建

## 已验证的行为

- A、B、C、D 组测试全部通过；原有兼容测试全部通过。
- 受保护模式下，拒绝请求不会执行业务、不会创建任务、不会返回缓存结果。
- 同作用域并发提交相同幂等请求只执行一次；参数/方法/作用域冲突按约定隔离或报错。
- 取消与成功并发时真实成功保留；`unknown` 任务不会自动重放。
- 资源超限调用返回 `OVERLOADED`，队列/流/配额释放后可恢复。
- 响应和日志不包含原始堆栈、令牌、授权头、Cookie 或二进制正文。

## 剩余限制与后续计划

### 任务与分布式部署

- [ ] 外部 `QrpcTaskStore` / `QrpcScopedTaskStore` 实现（Redis / 数据库），按契约保证原子 `begin`、条件更新、容量统计与查询索引。
- [ ] 外部 `QrpcTaskIdGenerator` 实现（Redis INCR / 统一 UUID 服务），保证多实例 `taskId` 全局唯一。
- [ ] 多实例任务路由：任务查询/取消需要路由到执行实例，或完全读取共享存储并处理跨实例取消请求。
- [ ] 分布式任务租约/心跳/故障恢复：进程崩溃后的 `running`/`cancelling`/`unknown` 核对与人工对账流程。
- [ ] 已完成大结果的外部转存插件（保留执行凭据并按需加载）。
- [ ] 任务事件订阅（创建/完成/失败/取消/过期/unknown）与状态推送（可结合 `notify` / `stream`）。
- [ ] 任务列表/分页查询、任务审计日志查询。
- [ ] Stream 的完整订阅授权/撤权推送与慢消费者暂停生产策略。

### 指标与可观测性

- [ ] Prometheus 适配器（`QrpcMetrics` → `prom-client`）。
- [ ] OpenTelemetry 适配器（指标 + trace）。
- [ ] 分布式追踪：`traceparent` 透传、每次 dispatch 的 span、`taskId` 关联。
- [ ] 日志采样策略、外部日志 sink 接入（当前提供脱敏 structured logger hook）。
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
- [ ] 外部存储迁移脚本/演练工具（旧无作用域记录离线核对与版本化索引切换）。
