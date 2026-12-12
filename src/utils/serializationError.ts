export interface SerializationErrorOptions {
    /** Include the stack trace. Defaults to false when NODE_ENV === 'production'. */
    includeStack?: boolean;
}

const isError = (e: any) => {
    return e instanceof Error
        || (!!e && typeof e.message === 'string' && typeof e.stack === 'string');
};

const defaultIncludeStack = (): boolean => {
    try {
        return !(typeof process !== 'undefined' && process.env && process.env.NODE_ENV === 'production');
    } catch (e) {
        return true;
    }
};

/**
 * Serialize any thrown value into a string. Always returns a string, so falsy
 * throws (undefined/null/0/false) never become a missing `remoteThrowed` field.
 * Stack traces are omitted in production to avoid leaking server internals.
 */
export const serializationError = (e: any, options?: SerializationErrorOptions): string => {
    if (e === undefined || e === null) {
        return `Remote call failed with ${String(e)}.`;
    }

    if (isError(e)) {
        const includeStack = options?.includeStack ?? defaultIncludeStack();
        const propertyNames = Object.getOwnPropertyNames(e)
            .filter(name => name !== 'stack' || includeStack);
        try {
            return JSON.stringify(e, propertyNames);
        } catch (serializationFailure) {
            return String((e as any).message ?? e);
        }
    }

    if (typeof e === 'string') {
        return e || 'Remote call failed with an empty error.';
    }

    try {
        const serialized = JSON.stringify(e);
        return serialized === undefined ? String(e) : serialized;
    } catch (serializationFailure) {
        return String(e);
    }
};
