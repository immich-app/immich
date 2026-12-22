import { JsonSchemaSchema } from 'src/dtos/json-schema.dto.js';

describe('JsonSchemaSchema', () => {
  it('should leave precision unset when the schema omits it', () => {
    const schema = JsonSchemaSchema.parse({
      type: 'object',
      properties: { radius: { type: 'number', title: 'Maximum distance', description: 'Kilometres', minimum: 0 } },
    });

    expect(schema.properties?.radius).not.toHaveProperty('precision');
  });

  it('should keep an explicit precision', () => {
    const schema = JsonSchemaSchema.parse({
      type: 'object',
      properties: { latitude: { type: 'number', title: 'Latitude', description: 'Degrees', precision: 0.000001 } },
    });

    expect(schema.properties?.latitude.precision).toBe(0.000001);
  });
});
