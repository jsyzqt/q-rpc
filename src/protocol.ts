// Environment-agnostic protocol: message types, binary codec and frame codec.
export * from './interfaces';
export * as BinaryCodec from './utils/binaryCodec';
export * as WsFrame from './utils/wsFrame';
export { BINARY_PLACEHOLDER_PREFIX } from './utils/binaryCodec';
export { encodeFrame, decodeFrame, toUint8Array } from './utils/wsFrame';
