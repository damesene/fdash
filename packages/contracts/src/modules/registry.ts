/**
 * The contracts' half of feature modules (ADR-0031, ADR-0032): the per-user data each module
 * declares with `defineUserData`, one line per module. Server and client both read this registry;
 * the server refuses every key that is not in it, and a stored file whose key is gone (an orphan of
 * a removed module) is only reported, never deleted. Removing a module is deleting its folder here
 * and its lines in this file and `modules/index.ts`.
 */
import type { UserDataDefinition } from "../user-data/define-user-data.ts";
import { BOOKMARKS_DATA } from "./bookmarks/index.ts";
import { FOLDER_DOWNLOAD_DATA } from "./folder-download/index.ts";
import { TAB_SETS_DATA } from "./tab-sets/index.ts";

export const USER_DATA_REGISTRY: Readonly<Record<string, UserDataDefinition>> = {
  bookmarks: BOOKMARKS_DATA,
  "tab-sets": TAB_SETS_DATA,
  "folder-download": FOLDER_DOWNLOAD_DATA,
};

/** Every declared key, in registry order. */
export const USER_DATA_DEFINITIONS: readonly UserDataDefinition[] = Object.values(USER_DATA_REGISTRY);
