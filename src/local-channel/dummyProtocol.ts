import { QrpcChannel } from '../interfaces';

/**
 * In-memory channel used for testing / direct calls. Binary values are passed
 * through untouched because there is no serialization boundary.
 */
export class DummyProtocol implements QrpcChannel {
    private cb: (data: any) => Promise<any>;

    constructor(cb: (data: any) => Promise<any>) {
        this.cb = cb;
    }

    async send(obj: any) {
        return await this.cb(obj);
    }
}
