import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      context.parentURL?.endsWith('.ts') &&
      !/\.[a-z0-9]+$/i.test(specifier)
    ) {
      for (const ext of ['.ts', '/index.ts']) {
        const candidateUrl = new URL(specifier + ext, context.parentURL);
        if (existsSync(fileURLToPath(candidateUrl))) {
          return nextResolve(candidateUrl.href, context);
        }
      }
    }
    return nextResolve(specifier, context);
  },
});
