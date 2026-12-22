// Entry for ComponentizeJS: the WIT world's exports as top-level ESM exports, on the pure build.
import { plugin } from "../js/pure.ts";

export const ping = plugin.ping;
export const hashBegin = plugin.hashBegin;
export const hashUpdate = plugin.hashUpdate;
export const hashFinish = plugin.hashFinish;
export const imageInfo = plugin.imageInfo;
// WIT u64 arrives as bigint; the shared logic ignores size, so no conversion is needed here.
export const plan = plugin.plan;
export const planJson = (entries: string): string => plugin.planJson(entries);
