import { truncateServerErrorMessage } from '#lib/utils/handle-error.ts';

describe('truncateServerErrorMessage', () => {
  it('should not change a short message', () => {
    expect(truncateServerErrorMessage('Server error')).toEqual('Server error');
  });

  it('should not truncate a validation message that was previously cut at 75 characters', () => {
    const message = 'Validation failed: externalDomain: External domain must be an empty string or a valid URL';
    expect(message.length).toBeGreaterThan(75);
    expect(truncateServerErrorMessage(message)).toEqual(message);
  });

  it('should not change a message that is exactly the maximum length', () => {
    const message = 'a'.repeat(200);
    expect(truncateServerErrorMessage(message)).toEqual(message);
  });

  it('should truncate at a word boundary and append an ellipsis', () => {
    const message = 'one two three four five six';
    expect(truncateServerErrorMessage(message, 15)).toEqual('one two three…');
  });

  it('should treat a space exactly at the limit as a word boundary', () => {
    expect(truncateServerErrorMessage('abcdefghij klmnop', 10)).toEqual('abcdefghij…');
  });

  it('should cut at the limit when there is no usable word boundary', () => {
    expect(truncateServerErrorMessage('x'.repeat(30), 10)).toEqual(`${'x'.repeat(10)}…`);
  });
});
