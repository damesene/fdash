import type { PluginAction, PluginPlanTemplate } from "@fdash-app/application";
import { FormSchemaSchema, type pluginRuntime } from "@fdash-app/contracts";
import {
  type DomainError,
  domainError,
  type EntryName,
  err,
  ok,
  type Result,
  type TemplateOperation,
} from "@fdash-app/domain";
import {
  asPluginError,
  fromRuntimePath,
  fromRuntimePlan,
  runtimePaths,
  segmentsOf,
} from "./runtime-mapping.ts";

/*
 * Command answers (brief 8.5) from the plugin runtime interface (ADR-0023) to core terms, with the
 * path and plan rules of `runtime-mapping.ts`.
 */

/** What a command answered, in core terms; an invalid path or plan is the plugin's error. */
export function fromRuntimeAction(
  action: pluginRuntime.Action,
  pluginId: string,
): Result<PluginAction, DomainError> {
  switch (action.tag) {
    case "none":
      return ok({ type: "none" });
    case "showMessage":
      return ok({ type: "showMessage", level: action.val.level, text: action.val.text });
    case "openForm":
      return fromRuntimeForm(action.val, pluginId);
    case "startTask":
      return ok({
        type: "startTask",
        taskId: action.val.taskId,
        input: action.val.input,
        ...(action.val.label === undefined ? {} : { label: action.val.label }),
      });
    case "submitPlan": {
      const plan = fromRuntimePlan(action.val, pluginId);
      return plan.ok ? ok({ type: "submitPlan", plan: plan.value }) : asPluginError(plan.error, pluginId);
    }
    case "openPath": {
      const path = fromRuntimePath(action.val);
      return path.ok ? ok({ type: "openPath", path: path.value }) : asPluginError(path.error, pluginId);
    }
    case "createDraft": {
      const template = fromRuntimeTemplate(action.val);
      return template.ok
        ? ok({ type: "createDraft", template: template.value })
        : asPluginError(template.error, pluginId);
    }
  }
}

/** A form request: its schema must be the form subset fdash renders (brief 8.6). */
function fromRuntimeForm(
  form: pluginRuntime.FormRequest,
  pluginId: string,
): Result<PluginAction, DomainError> {
  const schema = FormSchemaSchema.safeParse(form.schema);
  if (!schema.success) {
    return err(
      domainError("PLUGIN_ERROR", `Plugin '${pluginId}' opened a form with an invalid schema`, {
        pluginId,
        issues: schema.error.issues.slice(0, 5).map((issue) => `${issue.path.join(".")}: ${issue.message}`),
      }),
    );
  }
  return ok({
    type: "openForm",
    form: {
      title: form.title,
      schema: schema.data,
      submitCommand: form.submitCommand,
      ...(form.initialValues === undefined ? {} : { initialValues: form.initialValues }),
      ...(form.context === undefined ? {} : { context: form.context }),
    },
  });
}

/**
 * A plan template (ADR-0027): inputs are full paths, outputs names below the folder chosen at
 * Start; names are validated like path segments.
 */
function fromRuntimeTemplate(template: pluginRuntime.PlanTemplate): Result<PluginPlanTemplate, DomainError> {
  const operations: TemplateOperation[] = [];
  for (const operation of template.operations) {
    const inputs = runtimePaths(operation.inputs);
    if (!inputs.ok) return inputs;
    const outputs: EntryName[][] = [];
    for (const output of operation.declaredOutputs) {
      const names = segmentsOf(output.segments);
      if (!names.ok) return names;
      outputs.push(names.value);
    }
    operations.push({
      operationId: operation.operationId,
      input: operation.input,
      inputs: inputs.value,
      declaredOutputs: outputs,
    });
  }
  return ok({ title: template.title, operations, conflictPolicy: template.conflictPolicy });
}
