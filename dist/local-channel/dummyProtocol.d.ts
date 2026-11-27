import { QrpcChannel } from '../interfaces';
/**
 * In-memory channel used for testing / direct calls. Binary values are passed
 * through untouched because there is no serialization boundary.
 */
export declare class DummyProtocol implements QrpcChannel {
    private cb;
    constructor(cb: (data: any) => Promise<any>);
    send(obj: any): Promise<any>;
}
//# sourceMappingURL=dummyProtocol.d.ts.map