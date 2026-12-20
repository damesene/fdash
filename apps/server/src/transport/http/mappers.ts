import { toPathDto } from "@fdash/adapters-node";
import type { RootDto, UserDto } from "@fdash/contracts";
import type { Root, UserIdentity } from "@fdash/domain";

/** Domain to wire mapping lives at the boundary (brief 4.1): contracts know nothing about the domain. */

export function toRootDto(root: Root): RootDto {
  return { path: toPathDto(root.path), label: root.label, capabilities: { ...root.capabilities } };
}

export function toUserDto(identity: UserIdentity): UserDto {
  return { id: identity.id, displayName: identity.displayName };
}
