"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getUniqueID = void 0;
/**
 * Monotonic, collision-resistant id generator.
 *
 * Format: `<timestamp base36>-<per-process counter base36>-<instance random>`.
 * The counter guarantees uniqueness within a process even if the clock moves
 * backwards or several ids are created in the same millisecond; the random
 * instance suffix separates processes/browser tabs.
 */
let counter = 0;
const instanceId = Math.random().toString(36).slice(2, 10) || 'inst';
const MAX_COUNTER = 0x7fffffff;
const getUniqueID = () => {
    counter = counter >= MAX_COUNTER ? 1 : counter + 1;
    return `${Date.now().toString(36)}-${counter.toString(36)}-${instanceId}`;
};
exports.getUniqueID = getUniqueID;
//# sourceMappingURL=random-id.js.map