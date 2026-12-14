import type { QrpcCallContext } from './interfaces';
/** Mark a structured call context so parseMethod can separate it from business args. */
export declare const markCallContext: (context: QrpcCallContext) => QrpcCallContext;
export declare const isQrpcCallContext: (value: any) => value is QrpcCallContext;
//# sourceMappingURL=context.d.ts.map