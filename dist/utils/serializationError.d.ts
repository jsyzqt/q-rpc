export interface SerializationErrorOptions {
    /** Include the stack trace. Defaults to false when NODE_ENV === 'production'. */
    includeStack?: boolean;
}
/**
 * Serialize any thrown value into a string. Always returns a string, so falsy
 * throws (undefined/null/0/false) never become a missing `remoteThrowed` field.
 * Stack traces are omitted in production to avoid leaking server internals.
 */
export declare const serializationError: (e: any, options?: SerializationErrorOptions) => string;
//# sourceMappingURL=serializationError.d.ts.map