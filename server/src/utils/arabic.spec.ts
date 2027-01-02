import { getSearchTokenVariants, normalizeArabicForSearch } from 'src/utils/arabic.js';

describe('Arabic search normalization', () => {
  it('should normalize Arabic letter variants', () => {
    expect(normalizeArabicForSearch('أحمد إسلام آمن ٱبن مصطفى فاطمة')).toBe('احمد اسلام امن ابن مصطفي فاطمه');
  });

  it('should remove diacritics and tatweel', () => {
    expect(normalizeArabicForSearch('القَاهِرَةُ الـقَاهِرَة')).toBe('القاهره القاهره');
  });

  it('should leave Latin text unchanged', () => {
    expect(normalizeArabicForSearch('Cafe 123')).toBe('Cafe 123');
  });

  it('should add a variant without the definite article', () => {
    expect(getSearchTokenVariants('القاهرة')).toEqual(['القاهره', 'قاهره']);
    expect(getSearchTokenVariants('قاهرة')).toEqual(['قاهره']);
  });

  it('should not strip short words or non-Arabic tokens', () => {
    expect(getSearchTokenVariants('اله')).toEqual(['اله']);
    expect(getSearchTokenVariants('alcatraz')).toEqual(['alcatraz']);
  });
});
