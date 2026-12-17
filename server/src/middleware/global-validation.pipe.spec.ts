import { ArgumentMetadata, BadRequestException } from '@nestjs/common';
import z from 'zod';
import { GlobalValidationPipe } from 'src/middleware/global-validation.pipe.js';

const validate = async (schema: z.ZodType, value: unknown) => {
  const metadata = { type: 'body', schema } as unknown as ArgumentMetadata;
  const error = await new GlobalValidationPipe().transform(value, metadata).catch((error: unknown) => error);
  expect(error).toBeInstanceOf(BadRequestException);
  return (error as BadRequestException).getResponse();
};

const issueFor = async (field: z.ZodType, value?: unknown) => {
  const { errors } = (await validate(z.object({ field }), { field: value })) as { errors: unknown[] };
  expect(errors).toHaveLength(1);
  return errors[0];
};

describe(GlobalValidationPipe.name, () => {
  it('should return the validation error envelope', async () => {
    await expect(validate(z.object({ field: z.string() }), {})).resolves.toEqual({
      message: 'Validation failed',
      errors: [{ code: 'invalid_type', path: ['field'], message: expect.any(String) }],
    });
  });

  it('should report array indices in the path as strings', async () => {
    const schema = z.object({ items: z.array(z.object({ id: z.string() })) });
    await expect(validate(schema, { items: [{ id: 'a' }, {}] })).resolves.toMatchObject({
      errors: [{ path: ['items', '1', 'id'] }],
    });
  });

  it.each([
    ['a wrong type', z.string(), 5, 'invalid_type'],
    ['an enum value', z.enum(['a']), 'b', 'invalid_value'],
    ['a union', z.union([z.string(), z.number()]), true, 'invalid_union'],
    ['a refinement', z.string().refine(() => false), 'a', 'custom'],
  ])("should keep Zod's code for %s and drop its other fields", async (_, field, value, code) => {
    await expect(issueFor(field, value)).resolves.toEqual({ code, path: ['field'], message: expect.any(String) });
  });

  it('should drop the keys of unrecognized keys', async () => {
    const response = await validate(z.strictObject({}), { secretKeyName: 'a' });
    expect(response).toEqual({
      message: 'Validation failed',
      errors: [{ code: 'unrecognized_keys', path: [], message: expect.any(String) }],
    });
  });

  it.each([
    ['an inclusive minimum', z.number().min(3), 2, { code: 'too_small', minimum: 3, inclusive: true }],
    ['an exclusive minimum', z.number().gt(0), 0, { code: 'too_small', minimum: 0, inclusive: false }],
    ['an inclusive maximum', z.array(z.string()).max(1), ['a', 'b'], { code: 'too_big', maximum: 1, inclusive: true }],
    ['an exact length', z.string().length(3), 'ab', { code: 'too_small', minimum: 3, inclusive: true, exact: true }],
  ])('should report %s', async (_, field, value, expected) => {
    await expect(issueFor(field, value)).resolves.toEqual({
      ...expected,
      path: ['field'],
      message: expect.any(String),
    });
  });

  it.each([
    ['email', z.email(), 'nope'],
    ['url', z.url(), 'nope'],
    ['uuid', z.uuid(), 'nope'],
    ['date', z.iso.date(), 'nope'],
    ['datetime', z.iso.datetime(), 'nope'],
    ['regex', z.string().regex(/^a$/), 'b'],
  ])('should report an invalid %s with its format', async (format, field, value) => {
    await expect(issueFor(field, value)).resolves.toEqual({
      code: 'invalid_format',
      path: ['field'],
      message: expect.any(String),
      format,
    });
  });

  it('should leave out a format outside the subset', async () => {
    await expect(issueFor(z.base64url(), '!!')).resolves.toEqual({
      code: 'invalid_format',
      path: ['field'],
      message: expect.any(String),
    });
  });

  it('should never return the input', async () => {
    const secret = 'super-secret-password-value';
    const schema = z.object({ password: z.string().max(5), pin: z.string().regex(/^\d{6}$/), token: z.enum(['a']) });
    const response = await validate(schema, { password: secret, pin: secret, token: secret });
    expect(JSON.stringify(response)).not.toContain(secret);
  });
});
