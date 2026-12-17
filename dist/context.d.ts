import type { QrpcCallContext } from './interfaces';
/** Mark a structured call context so parseMethod can separate it from business args. */
export declare const markCallContext: (context: QrpcCallContext) => QrpcCallContext;
export declare const isQrpcCallContext: (value: any) => value is QrpcCallContext;
/** Mark a call whose response comes from an existing idempotent/task record. */
export declare const markCallReplayed: (context: QrpcCallContext) => void;
export declare const isCallReplayed: (context: QrpcCallContext | undefined) => boolean;
//# sourceMappingURL=context.d.ts.map