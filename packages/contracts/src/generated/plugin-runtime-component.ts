// Generated from packages/contracts/wit by tooling/wit-codegen (ADR-0023). Do not edit:
// change the WIT and run `pnpm gen:plugin-runtime`.

import { GUEST_COMPONENT_TYPES } from "./plugin-runtime-component-guest.ts";
import { HOST_COMPONENT_TYPES } from "./plugin-runtime-component-host.ts";
import { type ComponentTypeBody, SHARED_COMPONENT_TYPES } from "./plugin-runtime-component-types.ts";

export { COMPONENT_EXPORTS } from "./plugin-runtime-component-guest.ts";
export { COMPONENT_IMPORTS } from "./plugin-runtime-component-host.ts";
export type {
  ComponentCase,
  ComponentField,
  ComponentFunction,
  ComponentType,
  ComponentTypeBody,
} from "./plugin-runtime-component-types.ts";

/** Every record, enum and variant of the runtime interface by TypeScript name. */
export const COMPONENT_TYPES: Readonly<Record<string, ComponentTypeBody>> = {
  ...SHARED_COMPONENT_TYPES,
  ...HOST_COMPONENT_TYPES,
  ...GUEST_COMPONENT_TYPES,
};
