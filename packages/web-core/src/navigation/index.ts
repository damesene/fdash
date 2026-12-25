/** Folder addresses, the navigation timeline and its controller. */

export { type AllTabsEntry, allTabsEntries } from "./all-tabs.ts";
export { type Crumb, crumbsOf, pathLabel } from "./crumbs.ts";
export { addressOf, PATH_PARAM } from "./folder-address.ts";
export {
  type AddressResolution,
  type BackEntries,
  NavigationController,
} from "./navigation-controller.ts";
export { TAB_PATH_ELLIPSIS, TAB_PATH_SEPARATOR, type TabTitle, tabName, tabTitles } from "./tab-titles.ts";
