export type ExtLocale = 'en' | 'zh-CN';
export type ExtLanguagePref = 'system' | ExtLocale;

export const EXT_LANG_KEY = 'rebug-ext-language';

export function detectSystemLocale(win: { navigator?: Navigator } = globalThis): ExtLocale {
  const nav = win.navigator;
  if (!nav) return 'en';
  const candidates = nav.languages?.length ? nav.languages : [nav.language];
  for (const lang of candidates) {
    if (!lang) continue;
    const lower = lang.toLowerCase();
    if (lower.startsWith('zh')) return 'zh-CN';
    if (lower.startsWith('en')) return 'en';
  }
  return 'en';
}

export function readExtLanguagePref(): ExtLanguagePref {
  try {
    const saved = localStorage.getItem(EXT_LANG_KEY);
    if (saved === 'en' || saved === 'zh-CN' || saved === 'system') return saved;
  } catch {
    // Ignore storage read errors.
  }
  return 'system';
}

export function saveExtLanguagePref(pref: ExtLanguagePref): void {
  try {
    localStorage.setItem(EXT_LANG_KEY, pref);
  } catch {
    // Ignore storage write errors.
  }
}

export function resolveExtLocale(pref: ExtLanguagePref = readExtLanguagePref()): ExtLocale {
  return pref === 'system' ? detectSystemLocale() : pref;
}
