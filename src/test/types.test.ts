import { QrpcClientFactory, Remote } from '../local';

class Service {
    sync(n: number) {
        return n;
    }

    async asyncFn(s: string) {
        return s;
    }

    prop = 1;
}

const factory = new QrpcClientFactory({
    async send() {
        return { isErr: false, remoteReturned: undefined } as any;
    },
});

const remote: Remote<Service> = factory.loadRemote<Service>();

if (false) {
    // Sync methods become Promise-returning; async methods are awaited.
    const syncResult: Promise<number> = remote.sync(1);
    const asyncResult: Promise<string> = remote.asyncFn('x');

    // @ts-expect-error non-function properties are excluded from Remote<T>
    remote.prop;

    void syncResult;
    void asyncResult;
}

console.log('all type tests passed');
