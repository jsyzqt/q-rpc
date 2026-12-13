// TypeScript 7 ships an extensionless ESM entry (`bin/tsc`) which Node 18
// refuses to load ("Unknown file extension"). Importing the ESM entry directly
// runs the same native compiler and works on Node 18+.
import '../node_modules/typescript/lib/tsc.js';
