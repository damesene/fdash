import i18next, { type i18n } from "i18next";
import { initReactI18next } from "react-i18next";
import { EN } from "./en.ts";

/** All UI strings go through i18next (brief 11.10); English is the only locale in v1. */
export function createI18n(): i18n {
  const instance = i18next.createInstance();
  void instance.use(initReactI18next).init({
    lng: "en",
    fallbackLng: "en",
    resources: { en: { translation: EN } },
    interpolation: { escapeValue: false },
    initAsync: false,
  });
  return instance;
}
