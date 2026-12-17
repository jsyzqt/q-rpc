import { QrpcDispatcher } from '../interfaces';
import type { QrpcTaskRegistry } from '../tasks';
import type { QrpcMetrics } from '../metrics';
import { QrpcPolicyOptions } from '../policy';
export type QrpcNextFunction = (err?: any) => void;
export type QrpcRequestHandler = (req: any, res: any, next: QrpcNextFunction) => any;
export interface QrpcBodyParserOptions {
    limit?: string | number;
    strict?: boolean;
    type?: any;
    reviver?: (key: string, value: any) => any;
    verify?: (req: any, res: any, buf: any, encoding: string) => void;
    [key: string]: any;
}
export interface QrpcUploadLimits {
    fieldNameSize?: number;
    fieldSize?: number;
    fields?: number;
    fileSize?: number;
    files?: number;
    parts?: number;
    headerPairs?: number;
    [key: string]: any;
}
export interface QrpcMultipartOptions {
    dest?: string;
    storage?: any;
    fileFilter?: any;
    limits?: QrpcUploadLimits;
    preservePath?: boolean;
    [key: string]: any;
}
export interface QrpcParserDispatchOptions extends QrpcPolicyOptions<any, any> {
    taskRegistry?: QrpcTaskRegistry;
    metrics?: QrpcMetrics;
}
export declare class QrpcParser {
    /**
     * Content-type aware middleware. Handles both `application/json` and
     * `multipart/form-data` requests, and returns binary responses as multipart.
     */
    static rpc<T = any>(qrpcServer: QrpcDispatcher, bodyParserOptions?: QrpcBodyParserOptions, multerOptions?: QrpcMultipartOptions, dispatchOptions?: QrpcParserDispatchOptions): QrpcRequestHandler[];
    static rpcJson<T = any>(qrpcServer: QrpcDispatcher, bodyParserOptions?: QrpcBodyParserOptions, dispatchOptions?: QrpcParserDispatchOptions): QrpcRequestHandler[];
    static rpcMultipart<T = any>(qrpcServer: QrpcDispatcher, multerOptions?: QrpcMultipartOptions, dispatchOptions?: QrpcParserDispatchOptions): QrpcRequestHandler[];
}
//# sourceMappingURL=qrpcParser.d.ts.map