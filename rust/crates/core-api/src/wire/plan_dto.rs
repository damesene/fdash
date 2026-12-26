//! Plans between domain and wire form.
//!
//! A `writeFile` operation travels as its size and SHA-256 digest only (P-13): its content reaches the
//! worker on a binary stream and is given to [`plan_from_dto`] by operation index. The stored
//! `plan_json` column keeps the content.

use std::collections::HashMap;

use fdash_contracts as dto;
use fdash_domain::{
    DomainError, DomainErrorCode, FileContent, Operation, Plan, PlanId, PlanOrigin, PluginOperation,
};
use fdash_json::Json;

use super::file_edit_dto::{edit_from_dto, edit_to_dto, sha256_of};
use super::path_dto::{
    from_path_dto, from_segment_dto, paths_from_dto, plain_text, to_path_dto, to_segment_dto,
};
use super::values::{conflict_policy_from_dto, conflict_policy_to_dto};

/// `WriteFile` contents of a plan by operation index (the bytes the wire form leaves out).
pub type WriteFileContents = HashMap<usize, FileContent>;

/// The SHA-256 digest of `writeFile` content as lower-case hex digits, the form plans on the wire have.
pub fn write_file_digest(content: &FileContent) -> &str {
    content.digest(sha256_of)
}

/// `expires_at` is set for a plan that waits in the plan store.
pub fn plan_to_dto(plan: &Plan, expires_at: Option<u64>) -> dto::PlanDto {
    dto::PlanDto {
        id: plan.id.to_string(),
        title: plan.title.clone(),
        origin: match &plan.origin {
            PlanOrigin::Core => dto::PlanOrigin::Core,
            PlanOrigin::Plugin { plugin_id } => dto::PlanOrigin::Plugin(dto::PlanOriginPlugin {
                plugin_id: plugin_id.as_str().into(),
            }),
        },
        operations: plan.operations.iter().map(operation_to_dto).collect(),
        conflict_policy: conflict_policy_to_dto(plan.conflict_policy),
        requires_confirmation: plan.requires_confirmation(),
        expires_at,
    }
}

/// A wire plan as a domain plan; whether it needs confirmation follows from the origin and operations
/// again. Each `writeFile` operation needs its content in `contents`, of the size and digest the plan
/// names; `edits` say how those that change a file are made.
pub fn plan_from_dto(
    plan: &dto::PlanDto,
    contents: &WriteFileContents,
    edits: &[dto::WorkerFileEdit],
) -> Result<Plan, DomainError> {
    let operations = plan.operations.iter().enumerate();
    Ok(Plan {
        operations: operations
            .map(|(index, operation)| {
                let at_index = super::count_to_dto(index);
                let edit = edits.iter().find(|edit| edit.operation_index == at_index);
                operation_from_dto(operation, contents.get(&index), edit)
            })
            .collect::<Result<_, _>>()?,
        id: PlanId::parse(&plan.id)?,
        title: plan.title.clone(),
        origin: match &plan.origin {
            dto::PlanOrigin::Core => PlanOrigin::Core,
            dto::PlanOrigin::Plugin(plugin) => PlanOrigin::Plugin {
                plugin_id: plain_text(&plugin.plugin_id)?,
            },
        },
        conflict_policy: conflict_policy_from_dto(plan.conflict_policy),
    })
}

pub fn operation_to_dto(operation: &Operation) -> dto::OperationDto {
    use dto::OperationDto as Dto;
    match operation {
        Operation::Mkdir { path } => Dto::Mkdir(dto::OperationMkdir {
            path: to_path_dto(path),
        }),
        Operation::Delete { path } => Dto::Delete(dto::OperationDelete {
            path: to_path_dto(path),
        }),
        Operation::Copy { from, to } => Dto::Copy(dto::OperationCopy {
            from: to_path_dto(from),
            to: to_path_dto(to),
        }),
        Operation::Move { from, to } => Dto::Move(dto::OperationMove {
            from: to_path_dto(from),
            to: to_path_dto(to),
        }),
        Operation::Rename { path, new_name } => Dto::Rename(dto::OperationRename {
            path: to_path_dto(path),
            new_name: to_segment_dto(new_name),
        }),
        Operation::WriteFile { path, content } => Dto::WriteFile(dto::OperationWriteFile {
            path: to_path_dto(path),
            size: super::count_to_dto(content.len()),
            sha256: write_file_digest(content).to_owned(),
            edit: None,
        }),
        Operation::EditFile(edit) => Dto::WriteFile(edit_to_dto(edit)),
        Operation::Plugin(operation) => Dto::PluginOperation(dto::OperationPluginOperation {
            plugin_id: operation.plugin_id.as_str().into(),
            operation_id: operation.operation_id.as_str().into(),
            input: operation.input.clone(),
            inputs: operation.inputs.iter().map(to_path_dto).collect(),
            declared_outputs: operation.declared_outputs.iter().map(to_path_dto).collect(),
        }),
    }
}

/// A wire operation as a domain one; a `writeFile` operation needs `content` that fits it, and one that
/// changes a file also how: `edit`.
pub fn operation_from_dto(
    operation: &dto::OperationDto,
    content: Option<&FileContent>,
    edit: Option<&dto::WorkerFileEdit>,
) -> Result<Operation, DomainError> {
    use dto::OperationDto as Dto;
    Ok(match operation {
        Dto::Mkdir(mkdir) => Operation::Mkdir {
            path: from_path_dto(&mkdir.path)?,
        },
        Dto::Delete(delete) => Operation::Delete {
            path: from_path_dto(&delete.path)?,
        },
        Dto::Copy(copy) => Operation::Copy {
            from: from_path_dto(&copy.from)?,
            to: from_path_dto(&copy.to)?,
        },
        Dto::Move(moved) => Operation::Move {
            from: from_path_dto(&moved.from)?,
            to: from_path_dto(&moved.to)?,
        },
        Dto::Rename(rename) => Operation::Rename {
            path: from_path_dto(&rename.path)?,
            new_name: from_segment_dto(&rename.new_name)?,
        },
        Dto::WriteFile(write) => match (&write.edit, edit) {
            (None, None) => Operation::WriteFile {
                path: from_path_dto(&write.path)?,
                content: checked_content(write, content)?.clone(),
            },
            (Some(summary), Some(edit)) => {
                let content = received(content)?;
                Operation::EditFile(edit_from_dto(write, summary, edit, content)?.into())
            }
            // An edit without the way to make it must never be taken for a new content of the file.
            _ => return Err(refused("The edits do not match the plan")),
        },
        Dto::PluginOperation(plugin) => Operation::Plugin(PluginOperation {
            plugin_id: plain_text(&plugin.plugin_id)?,
            operation_id: plain_text(&plugin.operation_id)?,
            input: plugin.input.clone(),
            inputs: paths_from_dto(&plugin.inputs)?,
            declared_outputs: paths_from_dto(&plugin.declared_outputs)?,
        }),
    })
}

fn refused(message: &str) -> DomainError {
    DomainError::new(DomainErrorCode::ProtocolError, message)
}

fn received(content: Option<&FileContent>) -> Result<&FileContent, DomainError> {
    content.ok_or_else(|| refused("The content of a writeFile operation is missing"))
}

fn checked_content<'a>(
    write: &dto::OperationWriteFile,
    content: Option<&'a FileContent>,
) -> Result<&'a FileContent, DomainError> {
    let content = received(content)?;
    let size = super::count_to_dto(content.len());
    if size == write.size && write_file_digest(content) == write.sha256 {
        return Ok(content);
    }
    let bytes = |size| Json::Number(super::numbers::size_to_dto(size));
    Err(
        refused("The content of a writeFile operation does not match its digest").with_details([
            ("expectedSize", bytes(write.size)),
            ("actualSize", bytes(size)),
        ]),
    )
}

#[cfg(test)]
mod tests {
    use fdash_contracts::{Contract as _, PlanDto, Wire as _};
    use fdash_domain::{
        ConflictPolicy, DomainErrorCode, EditChange, EditPiece, ExpectedFile, FileContent,
        FileEdit, FilePart, Operation, Plan, PlanId, PlanOrigin, PluginOperation, VfsPath,
    };
    use fdash_json::Json;

    use super::{WriteFileContents, plan_from_dto, plan_to_dto};
    use crate::wire::file_edits_to_dto;

    const NFO: &[u8] = b"<movie><title>Alien</title></movie>";

    fn at(text: &str) -> VfsPath {
        VfsPath::parse_text(text).unwrap()
    }

    /// A plan with an operation of every type; the content is that of operation 1.
    fn plan() -> Plan {
        let (from, to) = (at("/media/a"), at("/media/b"));
        Plan {
            id: PlanId::parse("plan-1").unwrap(),
            title: "Organize".into(),
            origin: PlanOrigin::Plugin {
                plugin_id: "movies".to_owned(),
            },
            operations: vec![
                Operation::Mkdir { path: to.clone() },
                Operation::WriteFile {
                    path: at("/media/b/movie.nfo"),
                    content: FileContent::new(NFO),
                },
                Operation::Copy {
                    from: from.clone(),
                    to: to.clone(),
                },
                Operation::Move {
                    from: from.clone(),
                    to: to.clone(),
                },
                Operation::Rename {
                    path: from.clone(),
                    new_name: to.name().unwrap().clone(),
                },
                Operation::Delete { path: from.clone() },
                Operation::Plugin(PluginOperation {
                    plugin_id: "archive-zip".to_owned(),
                    operation_id: "pack".to_owned(),
                    input: Json::parse(r#"{"level":9}"#).unwrap(),
                    inputs: vec![from],
                    declared_outputs: vec![to],
                }),
            ],
            conflict_policy: ConflictPolicy::Skip,
        }
    }

    #[test]
    fn a_content_travels_as_its_size_and_digest() {
        let dto = plan_to_dto(&plan(), Some(5));
        assert_eq!(
            dto.operations[1].to_json_text(),
            "{\"type\":\"writeFile\",\"path\":{\"rootId\":\"media\",\"segments\":[\"b\",\"movie.nfo\"]},\
             \"size\":35,\"sha256\":\"b4e3d013870b53f85b4dc97f8c597729040e8b4ed7cc0f1ad35d62960570839a\"}"
        );
        assert!(dto.requires_confirmation);
        assert_eq!(PlanDto::parse(dto.to_json()), Ok(dto));
    }

    #[test]
    fn the_plan_is_made_again_with_the_contents_received() {
        let contents = WriteFileContents::from([(1, FileContent::new(NFO))]);
        let rebuilt = plan_from_dto(&plan_to_dto(&plan(), None), &contents, &[]);
        assert_eq!(rebuilt, Ok(plan()));
    }

    #[test]
    fn a_content_that_does_not_fit_is_a_protocol_error() {
        let aliens = NFO.to_ascii_uppercase();
        for contents in [
            WriteFileContents::new(),
            WriteFileContents::from([(1, FileContent::new(&NFO[1..]))]),
            WriteFileContents::from([(1, FileContent::new(aliens))]),
            WriteFileContents::from([(0, FileContent::new(NFO))]),
        ] {
            let refused = plan_from_dto(&plan_to_dto(&plan(), None), &contents, &[]);
            assert_eq!(refused.unwrap_err().code, DomainErrorCode::ProtocolError);
        }
    }

    /// One operation that changes a file, with every kind of piece.
    fn edit_plan() -> Plan {
        let part = FilePart {
            offset: 0,
            length: 10,
            sha256: [0xab; 32],
        };
        let pieces = vec![
            EditPiece::New { length: 3 },
            EditPiece::Zeros { length: 5 },
            EditPiece::File {
                path: at("/media/cover.jpg"),
                part,
            },
            EditPiece::Old {
                offset: 10,
                length: 90,
            },
            EditPiece::New { length: 1 },
            EditPiece::File {
                path: at("/media/cover.jpg"),
                part,
            },
        ];
        let expected = ExpectedFile {
            size: 100,
            mtime_ms: -7,
            parts: vec![part],
        };
        let changes = vec![EditChange {
            label: "Title".to_owned(),
            before: None,
            after: Some("Alien".to_owned()),
        }];
        let content = FileContent::new(*b"tag!");
        let mut edit = FileEdit::new(at("/media/a.mp3"), expected, pieces, content, changes, true);
        edit.links = Some(2);
        edit.may_separate_links = true;
        Plan {
            operations: vec![Operation::EditFile(Box::new(edit))],
            ..plan()
        }
    }

    #[test]
    fn an_edit_is_a_write_that_says_what_changes() {
        let dto = plan_to_dto(&edit_plan(), None);
        assert_eq!(
            dto.operations[0].to_json_text(),
            "{\"type\":\"writeFile\",\"path\":{\"rootId\":\"media\",\"segments\":[\"a.mp3\"]},\"size\":119,\
             \"sha256\":\"7ee44436f127eb4e4c67b7f668ecf83fd8dbf7d7e51ccd5e4d1204e21564f6c8\",\
             \"edit\":{\"oldSize\":100,\"newBytes\":4,\"bytesToWrite\":119,\"hardLinks\":2,\
             \"takesFrom\":[{\"rootId\":\"media\",\"segments\":[\"cover.jpg\"]}],\
             \"changes\":[{\"label\":\"Title\",\"after\":\"Alien\"}],\"keepsTime\":true}}"
        );
        assert!(dto.requires_confirmation);
    }

    #[test]
    fn an_edit_is_made_again_only_with_everything_it_needs() {
        let plan = edit_plan();
        let (dto, edits) = (plan_to_dto(&plan, None), file_edits_to_dto(&plan));
        let contents = |bytes: &[u8]| WriteFileContents::from([(0, FileContent::new(bytes))]);
        assert_eq!(plan_from_dto(&dto, &contents(b"tag!"), &edits), Ok(plan));
        let mut shorter = edits.clone();
        shorter[0].pieces.pop();
        let mut without_edit = dto.clone();
        let fdash_contracts::OperationDto::WriteFile(write) = &mut without_edit.operations[0]
        else {
            panic!("no writeFile");
        };
        write.edit = None;
        for refused in [
            plan_from_dto(&dto, &contents(b"tag?"), &edits),
            plan_from_dto(&dto, &contents(b"tag!"), &[]),
            plan_from_dto(&dto, &WriteFileContents::new(), &edits),
            plan_from_dto(&dto, &contents(b"tag!"), &shorter),
            plan_from_dto(&without_edit, &contents(b"tag!"), &edits),
        ] {
            assert_eq!(refused.unwrap_err().code, DomainErrorCode::ProtocolError);
        }
    }
}
