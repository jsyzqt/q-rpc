import type { QrpcTaskDigest } from '../tasks';
export declare const TASK_DIGEST_VERSION = 1;
/** Versioned canonical JSON-like encoding used for idempotency digests. */
export declare const canonicalizeTaskArgs: (value: any) => Promise<string>;
/** Compute the versioned SHA-256 digest of validated task arguments. */
export declare const computeTaskDigest: (value: any) => Promise<QrpcTaskDigest>;
export declare const taskDigestsEqual: (a: QrpcTaskDigest | undefined, b: QrpcTaskDigest | undefined) => boolean;
//# sourceMappingURL=taskDigest.d.ts.map