import express from 'express';

import { QrpcClientFactory } from '../local';
import { qRPCServer } from '../remote';
import { FetchChannel } from '../local-channel/fetch';
import { QrpcParser } from '../remote-channel/qrpcParser';

class DemoService {
    async test(a: any, c: any, b: any) {
        return { a, c, b };
    }
}

const rpcServerIns = new qRPCServer<DemoService>(new DemoService());

const app = express();
app.post('/rpc', QrpcParser.rpc(rpcServerIns));

app.listen(2022).on('listening', async () => {
    const cf = new QrpcClientFactory(new FetchChannel('http://127.0.0.1:2022/rpc'), '1a');
    const remoteCall: any = cf.load();

    const a = await remoteCall.test(123, '111', {
        bytes: new Blob([Buffer.from([1, 1, 2, 3])]),
    });

    console.log(a);
});
