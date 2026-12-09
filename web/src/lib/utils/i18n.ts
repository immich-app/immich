import { defaultLang, type Lang } from '#lib/constants.ts';
import { locale, t, waitLocale } from 'svelte-i18n';
import { get, type Unsubscriber } from 'svelte/store';

export const getFormatter = async () => {
  let unsubscribe: Unsubscriber | undefined;
  await new Promise((resolve) => {
    unsubscribe = locale.subscribe((value) => value && resolve(value));
  });
  unsubscribe?.();

  await waitLocale();
  return get(t);
};

const aliases: Record<string, string> = {
  'zh-CN': 'zh-Hans',
  'zh-HK': 'zh-Hant',
  'zh-MO': 'zh-Hant',
  'zh-SG': 'zh-Hans',
  'zh-TW': 'zh-Hant',
};

const modules = import.meta.glob('#i18n/*.json');

const fileCodes = Object.keys(modules)
  .map((path) => /\/(\w+)\.json$/.exec(path)?.[1])
  .filter(Boolean) as string[];

export const convertBCP47 = (code: string) => code.replaceAll('_', '-');

export const langCodes = fileCodes.map((code) => convertBCP47(code));

// Place names are OSM name:<language> tags. These languages are mostly tagged under another key, or their readers
// fall back to a written standard.
const placeNameFallbacks: Record<string, string[]> = {
  fil: ['tl'],
  gsw: ['als', 'de'],
  kmr: ['ku'],
  lmo: ['it'],
  mfa: ['ms'],
  nb: ['no'],
  nn: ['no'],
  swg: ['de'],
  yue: ['zh-Hant'],
};

// OSM name:sr is Cyrillic, so a reader of the Latin script variant takes the English name before it. The language
// still ends the list, or the geocoder would add it straight after the tag. The cost: a place with neither name:sr-Latn
// nor name:en shows its Cyrillic name:sr even where its local name is Latin (name=Novi Grad, name:sr=Нови Град).
const placeNameOtherScriptVariants = new Set(['sr-Latn']);

const placeSearchLanguagePattern = /^[a-z]+(?:-[a-z]+)*$/i;

// https://github.com/kaisermann/svelte-i18n/blob/780932a3e1270d521d348aac8ba03be9df309f04/src/runtime/stores/locale.ts#L11
const getSubLocales = (locale: string) => {
  return convertBCP47(locale)
    .split('-')
    .map((_, i, arr) => arr.slice(0, i + 1).join('-'))
    .reverse();
};

export const getPlaceSearchLanguage = (code: string) => {
  const tag = convertBCP47(code);
  const canonical = aliases[tag] ?? tag;
  const [language] = canonical.split('-', 1);
  const subLocales = getSubLocales(canonical).filter((subLocale) => placeSearchLanguagePattern.test(subLocale));
  if (language === 'dev' || subLocales.length === 0) {
    return;
  }

  // The geocoder adds only a tag's primary language, right after the tag and only when the list leaves it out, so
  // every sublocale is listed in the order to try. Datasets store English names first, so a place without a name in
  // the interface language keeps that name.
  const fallbacks = (placeNameFallbacks[language] ?? []).flatMap((fallback) => getSubLocales(fallback));
  const afterDefault = subLocales.some((subLocale) => placeNameOtherScriptVariants.has(subLocale)) ? [language] : [];
  const preferred = [...subLocales, ...fallbacks].filter((subLocale) => !afterDefault.includes(subLocale));
  return [...new Set([...preferred, defaultLang.code, ...afterDefault])].join(',');
};

export const getClosestAvailableLocale = (locales: readonly string[], allLocales: readonly string[]) => {
  const allLocalesSet = new Set(allLocales.map((locale) => convertBCP47(locale)));
  return locales
    .map((locale) => aliases[locale] ?? locale)
    .find((locale) => getSubLocales(locale).some((subLocale) => allLocalesSet.has(subLocale)));
};

export const getPreferredLocale = () => getClosestAvailableLocale(navigator.languages, langCodes);

const rtlCodes = new Set([
  'ae',
  'aeb',
  'aii',
  'ajp',
  'apc',
  'apd',
  'ar',
  'ar_BH',
  'ar_DZ',
  'ar_EG',
  'ar_KW',
  'ar_LY',
  'ar_MA',
  'ar_SA',
  'ar_YE',
  'ara',
  'arc',
  'arq',
  'ars',
  'arz',
  'ave',
  'bal',
  'bcc',
  'bgn',
  'bqi',
  'ckb',
  'ckb_IR',
  'dv',
  'egy',
  'fa',
  'fa_AF',
  'fas',
  'glk',
  'ha',
  'he',
  'heb',
  'khw',
  'kmr',
  'ks',
  'ku',
  'lrc',
  'luz',
  'ms_Arab',
  'mzn',
  'nqo',
  'pa_PK',
  'pal',
  'per',
  'phn',
  'pnb',
  'prs',
  'ps',
  'rhg',
  'sam',
  'sd',
  'sdh',
  'skr',
  'syc',
  'syr',
  'ug',
  'ur',
  'ur_IN',
  'urd',
  'yi',
]);

const capitalize = (string: string) =>
  string
    .split(' ')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');

const nonIntlNames: Record<string, string> = {
  bi: 'Bislama',
  kxm: 'Khmer Surin',
  mfa: 'Malay (Pattani)',
  swg: 'Schwäbisch',
  tl: 'Tagalog',
};

const getLanguageName = (code: string) =>
  nonIntlNames[code] ?? capitalize(new Intl.DisplayNames([code], { type: 'language' }).of(code) ?? code);

export const langs: Lang[] = [
  ...fileCodes
    .map((code) => ({
      name: getLanguageName(convertBCP47(code)),
      code,
      loader: () => import(`#i18n/${code}.json`),
      rtl: rtlCodes.has(code),
    }))
    .sort((a, b) => a.code.localeCompare(b.code)),
  { name: 'Development (keys only)', code: 'dev', loader: () => Promise.resolve({ default: {} }) },
];
