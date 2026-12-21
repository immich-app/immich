import { findOrFail, removeById, replaceById } from '#lib/utils/array-utils.ts';

describe('replaceById', () => {
  it('replaces the matching item', () => {
    expect(replaceById({ id: 'b', name: 'new' })([{ id: 'b', name: 'old' }])).toEqual([{ id: 'b', name: 'new' }]);
  });

  it('keeps other items and order', () => {
    const items = [
      { id: 'a', name: 'a' },
      { id: 'b', name: 'old' },
      { id: 'c', name: 'c' },
    ];
    expect(replaceById({ id: 'b', name: 'new' })(items)).toEqual([
      { id: 'a', name: 'a' },
      { id: 'b', name: 'new' },
      { id: 'c', name: 'c' },
    ]);
  });

  it('returns undefined for an undefined list', () => {
    expect(replaceById({ id: 'b' })(undefined)).toBeUndefined();
  });
});

describe('removeById', () => {
  it('removes the matching item', () => {
    expect(removeById('b')([{ id: 'a' }, { id: 'b' }, { id: 'c' }])).toEqual([{ id: 'a' }, { id: 'c' }]);
  });

  it('keeps the list when nothing matches', () => {
    expect(removeById('d')([{ id: 'a' }, { id: 'b' }])).toEqual([{ id: 'a' }, { id: 'b' }]);
  });

  it('returns undefined for an undefined list', () => {
    expect(removeById('b')(undefined)).toBeUndefined();
  });
});

describe('findOrFail', () => {
  it('returns the matching item', () => {
    expect(findOrFail('b')([{ id: 'a' }, { id: 'b', name: 'b' }])).toEqual({ id: 'b', name: 'b' });
  });

  it('throws when the id is missing', () => {
    expect(() => findOrFail('c')([{ id: 'a' }, { id: 'b' }])).toThrow(new Error('Item c not found'));
  });

  it('throws for an empty list', () => {
    expect(() => findOrFail('a')([])).toThrow(new Error('Item a not found'));
  });
});
