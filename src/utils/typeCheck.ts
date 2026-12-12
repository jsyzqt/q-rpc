export type VariableCheckUnitType = {
    name: string,
    type: 'string' | 'number' | 'array',
}

// Cache the expected-name set per check list. `qRPCServer` reuses the same list
// instance for every request, so this avoids rebuilding it on each call.
const expectedNameCache = new WeakMap<VariableCheckUnitType[], Set<string>>();

const getExpectedNames = (checkList: VariableCheckUnitType[]): Set<string> => {
    let names = expectedNameCache.get(checkList);
    if (!names) {
        names = new Set(checkList.map(v => v.name));
        expectedNameCache.set(checkList, names);
    }
    return names;
};

/**
 * Validate that `data` contains exactly the expected fields with the expected
 * types. Pure - never mutates `data` or `checkList`.
 */
export const checkVariableType = (data: any, checkList: VariableCheckUnitType[]): boolean => {
    if (data === undefined || data === null) {
        throw new Error('Request input data is undefined.');
    }
    if (typeof data !== 'object' || Array.isArray(data)) {
        throw new Error('Request input data should be an object.');
    }

    const expectedNames = getExpectedNames(checkList);
    const unexpectedNames = Object.keys(data).filter(name => !expectedNames.has(name));
    if (unexpectedNames.length > 0) {
        throw new Error(`Unexcept variable in request input, which are ${JSON.stringify(unexpectedNames)}`);
    }

    for (const unit of checkList) {
        const value = data[unit.name];
        if (value === undefined) {
            throw new Error(`Request input variable check error. '${unit.name}' is missing.`);
        }
        if (unit.type === 'array') {
            if (!Array.isArray(value)) {
                throw new Error(`Request input variable type check error. Type of '${unit.name}' should be 'array'.`);
            }
        } else if (typeof value !== unit.type) {
            throw new Error(`Request input variable type check error. Type of '${unit.name}' should be '${unit.type}'.`);
        }
    }

    return true;
}
