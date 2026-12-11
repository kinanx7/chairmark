import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { Globe2 } from 'lucide-react';
import { translations } from './translations';
import turkish from './locales/tr.json';
import hindi from './locales/hi.json';
import urdu from './locales/ur.json';

const names = { en: 'English', ar: 'العربية', bn: 'বাংলা', tr: 'Türkçe', hi: 'हिन्दी', ur: 'اردو' };
const localeNames = { en: 'en-GB', ar: 'ar-SA-u-ca-gregory', bn: 'bn-BD', tr: 'tr-TR', hi: 'hi-IN', ur: 'ur-PK' };
const addedTranslations = { tr: turkish, hi: hindi, ur: urdu };
const LanguageContext = createContext(null);

export function LanguageProvider({ children }) {
  const [language, setLanguage] = useState(() => {
    const saved = localStorage.getItem('chairmark-language');
    if (Object.hasOwn(names, saved)) return saved;
    return navigator.languages.map((item) => item.split('-')[0]).find((item) => Object.hasOwn(names, item)) ?? 'en';
  });

  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = ['ar', 'ur'].includes(language) ? 'rtl' : 'ltr';
    localStorage.setItem('chairmark-language', language);
  }, [language]);

  const value = useMemo(() => {
    const locale = localeNames[language];
    function t(message, values = {}) {
      const translated = language === 'ar' ? translations[message]?.[0] :
        language === 'bn' ? translations[message]?.[1] : addedTranslations[language]?.[message];
      const text = translated ?? message;
      return text.replace(/\{(\w+)\}/g, (match, key) => values[key] ?? match);
    }
    return { language, setLanguage, t, locale, number: (amount) => new Intl.NumberFormat(locale).format(amount) };
  }, [language]);

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useI18n() {
  return useContext(LanguageContext);
}

export function LanguageSelect() {
  const { language, setLanguage, t } = useI18n();
  return <label className="language-select"><Globe2 size={16} />
    <select aria-label={t('Language')} value={language} onChange={(event) => setLanguage(event.target.value)}>
      {Object.entries(names).map(([code, name]) => <option key={code} value={code} lang={code}>{name}</option>)}
    </select>
  </label>;
}
