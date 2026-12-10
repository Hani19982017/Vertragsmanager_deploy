/* Bilingual German / Arabic with true RTL. Keys fall back to German, then to the key. */
import DE from './i18n-de.js';
import AR from './i18n-ar.js';

const DICT = { de: DE, ar: AR };
let lang = (() => { try { return localStorage.getItem('vm_lang') || 'de'; } catch (_) { return 'de'; } })();
if (!DICT[lang]) lang = 'de';

export const getLang = () => lang;
export function setLang(l) {
  lang = DICT[l] ? l : 'de';
  try { localStorage.setItem('vm_lang', lang); } catch (_) { /* private mode */ }
  applyDir();
}
export function applyDir() {
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
}

/** t('key', { n: 3 }) — {name} placeholders; plural forms via 'key|one|other' arrays. */
export function t(key, vars) {
  let s = DICT[lang][key];
  if (s === undefined) s = DE[key];
  if (s === undefined) return key;
  if (Array.isArray(s)) {
    const n = vars && typeof vars.n === 'number' ? vars.n : 0;
    s = lang === 'ar' ? arPlural(s, n) : (n === 1 ? s[0] : s[1]);
  }
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] === undefined ? m : vars[k]));
  return s;
}
// Arabic plural: [one, two, few(3-10), many(11+), zero?]
function arPlural(arr, n) {
  if (arr.length < 3) return n === 1 ? arr[0] : arr[arr.length - 1];
  if (n === 0 && arr[4]) return arr[4];
  if (n === 1) return arr[0];
  if (n === 2) return arr[1];
  if (n % 100 >= 3 && n % 100 <= 10) return arr[2];
  return arr[3];
}
export const has = (key) => DICT[lang][key] !== undefined || DE[key] !== undefined;
