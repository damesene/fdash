import type { FileEditSummaryDto, PlanDto } from "@fdash-app/contracts";

/** What a plan says of the change of an existing file (ADR-0049); `undefined`: the operation is no such change. */
export function editOf(operation: PlanDto["operations"][number] | undefined): FileEditSummaryDto | undefined {
  return operation?.type === "writeFile" ? operation.edit : undefined;
}

/**
 * The places of the edits whose file has other names (hard links), which keep the old content. They run only when the
 * user chose them.
 */
export function linkedEdits({ operations }: PlanDto): readonly number[] {
  return operations.flatMap((operation, index) => ((editOf(operation)?.hardLinks ?? 1) > 1 ? [index] : []));
}

/** Bytes that go to the disk for the edits of a plan without the operations `excluded`. */
export function editedBytes({ operations }: PlanDto, excluded: ReadonlySet<number>): number {
  return operations.reduce(
    (sum, operation, index) => sum + (excluded.has(index) ? 0 : (editOf(operation)?.bytesToWrite ?? 0)),
    0,
  );
}
