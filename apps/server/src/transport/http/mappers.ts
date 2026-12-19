import type { RootDto, UserDto } from "@fdash/contracts";
import type { Root, UserIdentity } from "@fdash/domain";

/** Domain to wire mapping lives at the boundary (brief 4.1): contracts know nothing about the domain. */

export function toRootDto(root: Root): RootDto {
  const dto: RootDto = { id: root.id, label: root.label, capabilities: { ...root.capabilities } };
  return root.mount === undefined
    ? dto
    : { ...dto, mount: { source: root.mount.source.toString(), providerId: root.mount.providerId } };
}

export function toUserDto(identity: UserIdentity): UserDto {
  return { id: identity.id, displayName: identity.displayName };
}
