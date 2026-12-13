import assert from 'assert';
import * as net from 'net';
import * as dgram from 'dgram';

import { qRPCServer } from '../remote';
import { QrpcClientFactory } from '../local';
import { dispatchRequest } from '../remote-channel/dispatch';
import { encodeFrame, decodeFrame } from '../utils/wsFrame';
import { QrpcMessage, QrpcChannel, rpcRequest, rpcResponse } from '../interfaces';

class EchoService {
    add(a: number, b: number) {
        return a + b;
    }

    echoBytes(data: any) {
        return data;
    }

    whoami() {
        return (this as any).__innerRpcObjects?.[0];
    }
}

const packTcp = (frame: Uint8Array): Buffer => {
    const header = Buffer.allocUnsafe(4);
    header.writeUInt32BE(frame.byteLength, 0);
    return Buffer.concat([header, Buffer.from(frame)]);
};

class TcpFrameReader {
    private buffer = Buffer.alloc(0);

    push(chunk: Buffer): Uint8Array[] {
        this.buffer = Buffer.concat([this.buffer, chunk]);
        const frames: Uint8Array[] = [];
        while (this.buffer.length >= 4) {
            const length = this.buffer.readUInt32BE(0);
            if (this.buffer.length < 4 + length) {
                break;
            }
            frames.push(this.buffer.subarray(4, 4 + length));
            this.buffer = this.buffer.subarray(4 + length);
        }
        return frames;
    }
}

const startTcpServer = async (rpc: qRPCServer<EchoService>): Promise<net.Server> => {
    const server = net.createServer(socket => {
        const reader = new TcpFrameReader();
        socket.on('error', () => { });
        socket.on('data', chunk => {
            for (const frame of reader.push(chunk)) {
                void (async () => {
                    const message = decodeFrame(frame) as QrpcMessage;
                    if (message.kind !== 'call') {
                        return;
                    }
                    const response = await dispatchRequest(rpc, message.request, {
                        transport: 'tcp',
                        remotePort: socket.remotePort,
                    });
                    socket.write(packTcp(await encodeFrame({ kind: 'result', id: message.id, response })));
                })();
            }
        });
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
    return server;
};

class TcpChannel implements QrpcChannel {
    private readonly socket: net.Socket;
    private readonly reader = new TcpFrameReader();
    private readonly pending = new Map<string, (response: rpcResponse) => void>();
    public readonly ready: Promise<void>;

    constructor(port: number) {
        this.socket = net.connect({ host: '127.0.0.1', port, localPort: 0 });
        this.ready = new Promise<void>((resolve, reject) => {
            this.socket.once('connect', () => resolve());
            this.socket.once('error', reject);
        });
        this.socket.on('data', chunk => {
            for (const frame of this.reader.push(chunk)) {
                const message = decodeFrame(frame) as QrpcMessage;
                if (message?.kind === 'result') {
                    const resolve = this.pending.get(message.id);
                    if (resolve) {
                        this.pending.delete(message.id);
                        resolve(message.response);
                    }
                }
            }
        });
    }

    get localPort(): number {
        return this.socket.localPort ?? 0;
    }

    async send(req: rpcRequest): Promise<rpcResponse> {
        await this.ready;
        const frame = await encodeFrame({ kind: 'call', id: req.id, request: req });
        return new Promise<rpcResponse>((resolve, reject) => {
            this.pending.set(req.id, resolve);
            this.socket.write(packTcp(frame), err => {
                if (err) {
                    this.pending.delete(req.id);
                    reject(err);
                }
            });
        });
    }

    close(): void {
        this.socket.destroy();
    }
}

const startUdpServer = async (rpc: qRPCServer<EchoService>): Promise<dgram.Socket> => {
    const socket = dgram.createSocket('udp4');
    socket.on('message', (data, rinfo) => {
        void (async () => {
            const message = decodeFrame(data) as QrpcMessage;
            if (message.kind !== 'call') {
                return;
            }
            const response = await dispatchRequest(rpc, message.request, {
                transport: 'udp',
                remotePort: rinfo.port,
            });
            const frame = await encodeFrame({ kind: 'result', id: message.id, response });
            socket.send(Buffer.from(frame), rinfo.port, rinfo.address);
        })();
    });
    await new Promise<void>(resolve => socket.bind(0, '127.0.0.1', () => resolve()));
    return socket;
};

class UdpChannel implements QrpcChannel {
    private readonly socket = dgram.createSocket('udp4');
    private readonly pending = new Map<string, (response: rpcResponse) => void>();
    public readonly ready: Promise<void>;

    constructor(private readonly port: number) {
        this.socket.on('message', data => {
            const message = decodeFrame(data) as QrpcMessage;
            if (message?.kind === 'result') {
                const resolve = this.pending.get(message.id);
                if (resolve) {
                    this.pending.delete(message.id);
                    resolve(message.response);
                }
            }
        });
        this.ready = new Promise<void>((resolve, reject) => {
            this.socket.once('error', reject);
            this.socket.once('listening', () => resolve());
            this.socket.bind(0, '127.0.0.1');
        });
    }

    get localPort(): number {
        return this.socket.address().port;
    }

    async send(req: rpcRequest): Promise<rpcResponse> {
        await this.ready;
        const frame = await encodeFrame({ kind: 'call', id: req.id, request: req });
        return new Promise<rpcResponse>((resolve, reject) => {
            this.pending.set(req.id, resolve);
            this.socket.send(Buffer.from(frame), this.port, '127.0.0.1', err => {
                if (err) {
                    this.pending.delete(req.id);
                    reject(err);
                }
            });
        });
    }

    close(): void {
        this.socket.close();
    }
}

const exercise = async (name: 'tcp' | 'udp', rpcFactory: () => any, clientPort: () => number) => {
    const rpc: any = rpcFactory();
    assert.strictEqual(await rpc.add(2, 3), 5, `${name} json call`);
    const bytes = await rpc.echoBytes(Buffer.from([1, 2]));
    assert.deepStrictEqual([...bytes], [1, 2], `${name} binary both ways`);
    const who = await rpc.whoami();
    assert.strictEqual(who.transport, name, `${name} context transport`);
    assert.strictEqual(who.remotePort, clientPort(), `${name} server sees client port`);
};

const main = async () => {
    const service = new EchoService();

    const tcpServer = await startTcpServer(new qRPCServer<EchoService>(service));
    const tcpPort = (tcpServer.address() as net.AddressInfo).port;
    const tcpChannel = new TcpChannel(tcpPort);
    try {
        await tcpChannel.ready;
        await exercise(
            'tcp',
            () => new QrpcClientFactory(tcpChannel).load(),
            () => tcpChannel.localPort,
        );
    } finally {
        tcpChannel.close();
        tcpServer.close();
    }

    const udpServer = await startUdpServer(new qRPCServer<EchoService>(service));
    const udpPort = (udpServer.address() as any).port;
    const udpChannel = new UdpChannel(udpPort);
    try {
        await udpChannel.ready;
        await exercise(
            'udp',
            () => new QrpcClientFactory(udpChannel).load(),
            () => udpChannel.localPort,
        );
    } finally {
        udpChannel.close();
        udpServer.close();
    }

    console.log('all tcp/udp tests passed');
};

main().catch(e => {
    console.error(e);
    process.exit(1);
});
