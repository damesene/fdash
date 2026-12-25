/** The page of the desktop app: the web app served by the core through the `fdash:` scheme. */
export const APP_URL = "fdash://app/";
/** The page of a window with one tab (ADR-0038); its id is the fragment. */
const WINDOW_PAGE = `${APP_URL}window.html#`;

/** Whether the app's page may open a window with this address: only one for a tab. */
export function isTabWindowUrl(url: string): boolean {
  return url.startsWith(WINDOW_PAGE);
}
