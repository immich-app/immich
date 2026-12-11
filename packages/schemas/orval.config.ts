import { defineConfig } from 'orval';

type SchemaNode = Record<string, unknown>;

const isSchemaNode = (value: unknown): value is SchemaNode => typeof value === 'object' && value !== null;

const formatsValidatedByZod = new Set(['date', 'date-time', 'uuid']);

const dropPatternsRepeatingFormat = (node: unknown): void => {
  if (Array.isArray(node)) {
    node.forEach(dropPatternsRepeatingFormat);
    return;
  }
  if (!isSchemaNode(node)) {
    return;
  }
  if (typeof node.format === 'string' && formatsValidatedByZod.has(node.format) && typeof node.pattern === 'string') {
    delete node.pattern;
  }
  Object.values(node).forEach(dropPatternsRepeatingFormat);
};

export default defineConfig({
  immich: {
    input: {
      target: '../../open-api/immich-openapi-specs.json',
      override: {
        transformer: (spec) => {
          dropPatternsRepeatingFormat(spec);
          return spec;
        },
      },
    },
    output: {
      schemas: { path: './build/index.ts', mode: 'single', type: 'zod' },
      override: {
        zod: {
          version: 4,
          generateReusableSchemas: true,
          unsupported: 'warn',
        },
      },
    },
  },
});
