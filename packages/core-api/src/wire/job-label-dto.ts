import type { JobLabelDto, JobLabelItemsDto } from "@fdash-app/contracts";
import {
  type DomainError,
  domainError,
  type EntryName,
  err,
  type JobLabel,
  type JobLabelItems,
  MAX_LABEL_NAMES,
  ok,
  type Result,
} from "@fdash-app/domain";
import { fromPathDto, fromSegmentDto, toPathDto, toSegmentDto } from "./path-dto.ts";

/**
 * A job's label between domain and wire form (HTTP, WebSocket) and its stored form (the `jobs`
 * table's `label_json`, which has the same shape today): names as path segments, the target as a
 * structured path (ADR-0004).
 */
export function labelToDto(label: JobLabel): JobLabelDto {
  switch (label.kind) {
    case "copy":
    case "move":
      return {
        kind: label.kind,
        items: itemsToDto(label.items),
        ...(label.target === undefined ? {} : { target: toPathDto(label.target) }),
      };
    case "delete":
      return { kind: "delete", items: itemsToDto(label.items) };
    case "rename":
      return { kind: "rename", items: itemsToDto(label.items), newName: toSegmentDto(label.newName) };
    case "download":
      return { kind: "download", items: itemsToDto(label.items), fileName: toSegmentDto(label.fileName) };
    case "newFolder":
    case "upload":
      return { kind: label.kind, items: itemsToDto(label.items), target: toPathDto(label.target) };
    case "plugin":
      return {
        kind: "plugin",
        pluginId: label.pluginId,
        ...(label.commandId === undefined ? {} : { commandId: label.commandId }),
        title: label.title,
        ...(label.items === undefined ? {} : { items: itemsToDto(label.items) }),
      };
    case "text":
      return { kind: "text", text: label.text };
  }
}

export function labelFromDto(dto: JobLabelDto): Result<JobLabel, DomainError> {
  switch (dto.kind) {
    case "copy":
    case "move": {
      const items = itemsFromDto(dto.items);
      if (!items.ok) return items;
      if (dto.target === undefined) return ok({ kind: dto.kind, items: items.value });
      const target = fromPathDto(dto.target);
      return target.ok ? ok({ kind: dto.kind, items: items.value, target: target.value }) : target;
    }
    case "delete": {
      const items = itemsFromDto(dto.items);
      return items.ok ? ok({ kind: "delete", items: items.value }) : items;
    }
    case "rename": {
      const items = itemsFromDto(dto.items);
      if (!items.ok) return items;
      const newName = fromSegmentDto(dto.newName);
      return newName.ok ? ok({ kind: "rename", items: items.value, newName: newName.value }) : newName;
    }
    case "download": {
      const items = itemsFromDto(dto.items);
      if (!items.ok) return items;
      const fileName = fromSegmentDto(dto.fileName);
      return fileName.ok ? ok({ kind: "download", items: items.value, fileName: fileName.value }) : fileName;
    }
    case "newFolder":
    case "upload": {
      const items = itemsFromDto(dto.items);
      if (!items.ok) return items;
      const target = fromPathDto(dto.target);
      return target.ok ? ok({ kind: dto.kind, items: items.value, target: target.value }) : target;
    }
    case "plugin": {
      const items = dto.items === undefined ? undefined : itemsFromDto(dto.items);
      if (items !== undefined && !items.ok) return items;
      return ok({
        kind: "plugin",
        pluginId: dto.pluginId,
        ...(dto.commandId === undefined ? {} : { commandId: dto.commandId }),
        title: dto.title,
        ...(items === undefined ? {} : { items: items.value }),
      });
    }
    case "text":
      return ok({ kind: "text", text: dto.text });
  }
}

function itemsToDto(items: JobLabelItems): JobLabelItemsDto {
  return { names: items.names.map(toSegmentDto), count: items.count };
}

function itemsFromDto(dto: JobLabelItemsDto): Result<JobLabelItems, DomainError> {
  if (dto.names.length > MAX_LABEL_NAMES || dto.names.length > dto.count) {
    return err(domainError("VALIDATION_ERROR", "A job label names more items than it may or has"));
  }
  const names: EntryName[] = [];
  for (const segment of dto.names) {
    const name = fromSegmentDto(segment);
    if (!name.ok) return name;
    names.push(name.value);
  }
  return ok({ names, count: dto.count });
}
