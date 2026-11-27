export type VariableCheckUnitType = {
    name: string;
    type: 'string' | 'number' | 'array';
};
/**
 * Validate that `data` contains exactly the expected fields with the expected
 * types. Pure - never mutates `data` or `checkList`.
 */
export declare const checkVariableType: (data: any, checkList: VariableCheckUnitType[]) => boolean;
//# sourceMappingURL=typeCheck.d.ts.map