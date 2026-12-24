//! The JSON the TypeScript side writes for a job.

use fdash_domain::{
    Job, JobDraft, JobLabel, JobLabelItems, JobProgress, JobReport, JobResult, JobTask,
    PlanTemplateDraft, TemplateOperation,
};
use fdash_json::Json;

use crate::write::{ToJson, object, optional, set, some};

impl ToJson for JobLabelItems {
    fn json(&self) -> Json {
        object([("names", some(&self.names)), ("count", some(&self.count))])
    }
}

impl ToJson for JobLabel {
    fn json(&self) -> Json {
        match self {
            Self::Copy { items, target } => object([
                ("kind", some("copy")),
                ("items", some(items)),
                ("target", optional(target.as_ref())),
            ]),
            Self::Move { items, target } => object([
                ("kind", some("move")),
                ("items", some(items)),
                ("target", optional(target.as_ref())),
            ]),
            Self::Delete { items } => object([("kind", some("delete")), ("items", some(items))]),
            Self::Rename { items, new_name } => object([
                ("kind", some("rename")),
                ("items", some(items)),
                ("newName", some(new_name)),
            ]),
            Self::NewFolder { items, target } => object([
                ("kind", some("newFolder")),
                ("items", some(items)),
                ("target", some(target)),
            ]),
            Self::Upload { items, target } => object([
                ("kind", some("upload")),
                ("items", some(items)),
                ("target", some(target)),
            ]),
            Self::Download { items, file_name } => object([
                ("kind", some("download")),
                ("items", some(items)),
                ("fileName", some(file_name)),
            ]),
            Self::Text { text } => object([("kind", some("text")), ("text", some(text))]),
            Self::Plugin {
                plugin_id,
                command_id,
                title,
                items,
            } => object([
                ("kind", some("plugin")),
                ("pluginId", some(plugin_id)),
                ("commandId", optional(command_id.as_ref())),
                ("title", some(title)),
                ("items", optional(items.as_ref())),
            ]),
        }
    }
}

impl ToJson for JobProgress {
    fn json(&self) -> Json {
        object([
            ("phase", some(&self.phase)),
            ("waiting", set(self.waiting)),
            ("bytesDone", some(&self.bytes_done)),
            ("bytesTotal", optional(self.bytes_total.as_ref())),
            ("itemsDone", some(&self.items_done)),
            ("itemsTotal", optional(self.items_total.as_ref())),
            ("currentItem", optional(self.current_item.as_ref())),
        ])
    }
}

impl ToJson for TemplateOperation {
    fn json(&self) -> Json {
        object([
            ("operationId", some(&self.operation_id)),
            ("input", some(&self.input)),
            ("inputs", some(&self.inputs)),
            ("declaredOutputs", some(&self.declared_outputs)),
        ])
    }
}

impl ToJson for PlanTemplateDraft {
    fn json(&self) -> Json {
        object([
            ("kind", some("planTemplate")),
            ("title", some(&self.title)),
            ("pluginId", some(&self.plugin_id)),
            ("pluginVersion", some(&self.plugin_version)),
            ("operations", some(&self.operations)),
            ("conflictPolicy", some(&self.conflict_policy)),
        ])
    }
}

impl ToJson for JobDraft {
    fn json(&self) -> Json {
        match self {
            Self::PlanTemplate(template) => template.json(),
            Self::Transfer(draft) => object([
                ("kind", some("transfer")),
                ("mode", some(&draft.mode)),
                ("sources", some(&draft.sources)),
            ]),
        }
    }
}

impl ToJson for JobTask {
    fn json(&self) -> Json {
        object([
            ("pluginId", some(&self.plugin_id)),
            ("taskName", some(&self.task_name)),
            ("input", some(&self.input)),
            ("pluginVersion", some(&self.plugin_version)),
        ])
    }
}

impl ToJson for JobReport {
    fn json(&self) -> Json {
        object([
            ("title", optional(self.title.as_ref())),
            ("rows", some(&self.rows)),
        ])
    }
}

impl ToJson for JobResult {
    fn json(&self) -> Json {
        object([
            ("planId", optional(self.plan_id.as_ref())),
            ("report", optional(self.report.as_ref())),
            ("itemsSkipped", optional(self.items_skipped.as_ref())),
            ("warnings", optional(self.warnings.as_ref())),
        ])
    }
}

impl ToJson for Job {
    fn json(&self) -> Json {
        let not_resumable = self.not_resumable.as_ref();
        object([
            ("id", some(&self.id)),
            ("kind", some(&self.kind)),
            ("status", some(&self.status)),
            ("ownerId", some(&self.owner_id)),
            ("label", some(&self.label)),
            ("plan", optional(self.plan.as_ref())),
            ("draft", optional(self.draft.as_ref())),
            ("task", optional(self.task.as_ref())),
            ("progress", some(&self.progress)),
            ("result", optional(self.result.as_ref())),
            ("error", optional(self.error.as_ref())),
            ("createdAt", some(&self.created_at)),
            ("startedAt", optional(self.started_at.as_ref())),
            ("finishedAt", optional(self.finished_at.as_ref())),
            ("attempt", some(&self.attempt)),
            (
                "notResumable",
                not_resumable.map(|reason| object([("reason", some(reason))])),
            ),
            ("retriedAs", optional(self.retried_as.as_ref())),
        ])
    }
}
