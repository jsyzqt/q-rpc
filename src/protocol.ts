// Environment-agnostic protocol: message types, error model, binary codec and frame codec.
export * from './interfaces';
export * from './errors';
export * as BinaryCodec from './utils/binaryCodec';
export * as WsFrame from './utils/wsFrame';
export { BINARY_PLACEHOLDER_PREFIX } from './utils/binaryCodec';
export { encodeFrame, decodeFrame, toUint8Array } from './utils/wsFrame';
