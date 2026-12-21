import i18next, { type i18n } from "i18next";
import { initReactI18next } from "react-i18next";
import { enabledWebModules, withModuleStrings } from "../modules/index.ts";
import { EN } from "./en.ts";

/**
 * All UI strings go through i18next (brief 11.10); English is the only locale in v1. The strings
 * of the feature modules that run are merged in (AGENTS.md "Features are modules").
 */
export function createI18n(): i18n {
  const instance = i18next.createInstance();
  void instance.use(initReactI18next).init({
    lng: "en",
    fallbackLng: "en",
    resources: { en: { translation: withModuleStrings(EN, enabledWebModules()) } },
    interpolation: { escapeValue: false },
    initAsync: false,
  });
  return instance;
}
