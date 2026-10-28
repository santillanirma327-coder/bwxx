// Enable Node's disk compilation cache before loading the TypeScript dependency graph.
// Cache failure is non-fatal and NODE_DISABLE_COMPILE_CACHE=1 retains the uncached path.
import { enableCompileCache } from 'node:module';
import { fileURLToPath } from 'node:url';

enableCompileCache(process.env.NODE_COMPILE_CACHE || fileURLToPath(new URL('../data/cache/node', import.meta.url)));
await import('./main.ts');
