import type { QrpcErrorInfo } from './errors';
/** Version of the WebSocket RPC protocol carried in each message. */
export declare const QRPC_PROTOCOL_VERSION = 2;
/** Capability advertised by clients that understand the `cancelling` state. */
export declare const QRPC_CANCEL_CANCELLING_CAPABILITY = "cancel-cancelling";
export interface QrpcCallMeta {
    /** Per-call timeout hint in ms. */
    timeout?: number;
    [key: string]: any;
}
export interface QrpcCallMessageV2 {
    v: typeof QRPC_PROTOCOL_VERSION;
    type: 'call';
    id: string;
    service: string;
    method: string;
    args: any[];
    meta?: QrpcCallMeta;
    /** Optional protocol capabilities; e.g. 'cancel-cancelling'. */
    capabilities?: string[];
}
export interface QrpcResultMessageV2 {
    v: typeof QRPC_PROTOCOL_VERSION;
    type: 'result';
    id: string;
    result?: any;
    error?: QrpcErrorInfo;
}
export interface QrpcNotifyMessageV2 {
    v: typeof QRPC_PROTOCOL_VERSION;
    type: 'notify';
    service?: string;
    method: string;
    args?: any[];
    meta?: QrpcCallMeta;
}
export interface QrpcCancelMessageV2 {
    v: typeof QRPC_PROTOCOL_VERSION;
    type: 'cancel';
    id: string;
    reason?: string;
}
export type QrpcCancelStatus = 'cancelling' | 'cancelled' | 'running' | 'completed' | 'unknown';
export interface QrpcCancelAckMessageV2 {
    v: typeof QRPC_PROTOCOL_VERSION;
    type: 'cancel-ack';
    id: string;
    status: QrpcCancelStatus;
    result?: any;
    error?: QrpcErrorInfo;
}
export interface QrpcPingMessageV2 {
    v: typeof QRPC_PROTOCOL_VERSION;
    type: 'ping';
    id?: string;
}
export interface QrpcPongMessageV2 {
    v: typeof QRPC_PROTOCOL_VERSION;
    type: 'pong';
    id?: string;
}
export interface QrpcStreamOpenMessageV2 {
    v: typeof QRPC_PROTOCOL_VERSION;
    type: 'stream-open';
    id: string;
    service?: string;
    method?: string;
    meta?: QrpcCallMeta;
}
export interface QrpcStreamDataMessageV2 {
    v: typeof QRPC_PROTOCOL_VERSION;
    type: 'stream-data';
    id: string;
    seq: number;
    data?: any;
}
export interface QrpcStreamEndMessageV2 {
    v: typeof QRPC_PROTOCOL_VERSION;
    type: 'stream-end';
    id: string;
    seq?: number;
    error?: QrpcErrorInfo;
}
export interface QrpcStreamCancelMessageV2 {
    v: typeof QRPC_PROTOCOL_VERSION;
    type: 'stream-cancel';
    id: string;
}
export type QrpcMessageV2 = QrpcCallMessageV2 | QrpcResultMessageV2 | QrpcNotifyMessageV2 | QrpcCancelMessageV2 | QrpcCancelAckMessageV2 | QrpcPingMessageV2 | QrpcPongMessageV2 | QrpcStreamOpenMessageV2 | QrpcStreamDataMessageV2 | QrpcStreamEndMessageV2 | QrpcStreamCancelMessageV2;
export declare const isQrpcMessageV2: (value: any) => value is QrpcMessageV2;
//# sourceMappingURL=wsProtocol.d.ts.map