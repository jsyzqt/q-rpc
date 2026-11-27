"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.checkVariableType = void 0;
/**
 * Validate that `data` contains exactly the expected fields with the expected
 * types. Pure - never mutates `data` or `checkList`.
 */
const checkVariableType = (data, checkList) => {
    if (data === undefined || data === null) {
        throw new Error('Request input data is undefined.');
    }
    if (typeof data !== 'object' || Array.isArray(data)) {
        throw new Error('Request input data should be an object.');
    }
    const expectedNames = checkList.map(v => v.name);
    const unexpectedNames = Object.keys(data).filter(name => !expectedNames.includes(name));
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
        }
        else if (typeof value !== unit.type) {
            throw new Error(`Request input variable type check error. Type of '${unit.name}' should be '${unit.type}'.`);
        }
    }
    return true;
};
exports.checkVariableType = checkVariableType;
//# sourceMappingURL=typeCheck.js.map