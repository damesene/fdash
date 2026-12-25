import { z } from "zod";

/**
 * The kind of device a request comes from (ADR-0053): a hint about which of the user's values fits, never a
 * right. `phone` gets the values of the set of that name; without the header, or with a name this fdash does
 * not know, the values of Everywhere hold. A malformed name is `VALIDATION_ERROR`.
 */
export const DEVICE_KIND_HEADER = "x-fdash-device";
export const DEVICE_KIND_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;
export const DeviceKindSchema = z.string().regex(DEVICE_KIND_PATTERN);

/** The sets of settings beside Everywhere: each is for the kind of device of the same name. */
export const SETTINGS_SETS = ["phone"] as const;

/**
 * Which values a change of settings writes: those of the named set, or without it those of Everywhere. In a
 * set, `null` puts a field back to Everywhere, and a value equal to that of Everywhere is not kept.
 */
export const SettingsSetQuery = z.object({ set: z.enum(SETTINGS_SETS).optional() });

export type SettingsSet = (typeof SETTINGS_SETS)[number];
