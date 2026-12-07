import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { Globe2 } from 'lucide-react';
import { translations } from './translations';

const names = { en: 'English', ar: 'العربية', bn: 'বাংলা' };
const localeNames = { en: 'en-GB', ar: 'ar-SA-u-ca-gregory', bn: 'bn-BD' };
const LanguageContext = createContext(null);

export function LanguageProvider({ children }) {
  const [language, setLanguage] = useState(() => {
    const saved = localStorage.getItem('chairmark-language');
    if (Object.hasOwn(names, saved)) return saved;
    return navigator.languages.map((item) => item.split('-')[0]).find((item) => Object.hasOwn(names, item)) ?? 'en';
  });

  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr';
    localStorage.setItem('chairmark-language', language);
  }, [language]);

  const value = useMemo(() => {
    const locale = localeNames[language];
    function t(message, values = {}) {
      const translated = translations[message]?.[language === 'ar' ? 0 : 1];
      const text = language === 'en' ? message : translated ?? message;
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
