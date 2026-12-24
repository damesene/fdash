//! Counterpart of `packages/core-api/src/wire/job-label-dto.ts`: a job's label between domain and wire
//! form, which is also its stored form (`label_json`).

use fdash_contracts as dto;
use fdash_domain::{DomainError, DomainErrorCode, JobLabel, JobLabelItems, MAX_LABEL_NAMES};

use super::numbers::{count_from_dto, count_to_dto};
use super::path_dto::{
    from_path_dto, from_segment_dto, plain_text, segments_from_dto, to_path_dto, to_segment_dto,
};

pub fn label_to_dto(label: &JobLabel) -> dto::JobLabelDto {
    use dto::JobLabelCopyOrMoveKind as Kind;
    use dto::JobLabelDto as Dto;
    let transfer = |kind, items, target: &Option<_>| {
        Dto::CopyOrMove(dto::JobLabelCopyOrMove {
            kind,
            items: items_to_dto(items),
            target: target.as_ref().map(to_path_dto),
        })
    };
    match label {
        JobLabel::Copy { items, target } => transfer(Kind::Copy, items, target),
        JobLabel::Move { items, target } => transfer(Kind::Move, items, target),
        JobLabel::Delete { items } => Dto::Delete(dto::JobLabelDelete {
            items: items_to_dto(items),
        }),
        JobLabel::Rename { items, new_name } => Dto::Rename(dto::JobLabelRename {
            items: items_to_dto(items),
            new_name: to_segment_dto(new_name),
        }),
        JobLabel::Download { items, file_name } => Dto::Download(dto::JobLabelDownload {
            items: items_to_dto(items),
            file_name: to_segment_dto(file_name),
        }),
        JobLabel::NewFolder { items, target } => Dto::NewFolder(dto::JobLabelNewFolder {
            items: items_to_dto(items),
            target: to_path_dto(target),
        }),
        JobLabel::Upload { items, target } => Dto::Upload(dto::JobLabelUpload {
            items: items_to_dto(items),
            target: to_path_dto(target),
        }),
        JobLabel::Plugin {
            plugin_id,
            command_id,
            title,
            items,
        } => Dto::Plugin(dto::JobLabelPlugin {
            plugin_id: plugin_id.as_str().into(),
            command_id: command_id.as_deref().map(Into::into),
            title: title.clone(),
            items: items.as_ref().map(items_to_dto),
        }),
        JobLabel::Text { text } => Dto::Text(dto::JobLabelText { text: text.clone() }),
    }
}

pub fn label_from_dto(label: &dto::JobLabelDto) -> Result<JobLabel, DomainError> {
    use dto::JobLabelCopyOrMoveKind as Kind;
    use dto::JobLabelDto as Dto;
    Ok(match label {
        Dto::CopyOrMove(label) => {
            let items = items_from_dto(&label.items)?;
            let target = label.target.as_ref().map(from_path_dto).transpose()?;
            match label.kind {
                Kind::Copy => JobLabel::Copy { items, target },
                Kind::Move => JobLabel::Move { items, target },
            }
        }
        Dto::Delete(label) => JobLabel::Delete {
            items: items_from_dto(&label.items)?,
        },
        Dto::Rename(label) => JobLabel::Rename {
            items: items_from_dto(&label.items)?,
            new_name: from_segment_dto(&label.new_name)?,
        },
        Dto::Download(label) => JobLabel::Download {
            items: items_from_dto(&label.items)?,
            file_name: from_segment_dto(&label.file_name)?,
        },
        Dto::NewFolder(label) => JobLabel::NewFolder {
            items: items_from_dto(&label.items)?,
            target: from_path_dto(&label.target)?,
        },
        Dto::Upload(label) => JobLabel::Upload {
            items: items_from_dto(&label.items)?,
            target: from_path_dto(&label.target)?,
        },
        Dto::Plugin(label) => JobLabel::Plugin {
            plugin_id: plain_text(&label.plugin_id)?,
            command_id: label.command_id.as_ref().map(plain_text).transpose()?,
            title: label.title.clone(),
            items: label.items.as_ref().map(items_from_dto).transpose()?,
        },
        Dto::Text(label) => JobLabel::Text {
            text: label.text.clone(),
        },
    })
}

fn items_to_dto(items: &JobLabelItems) -> dto::JobLabelItemsDto {
    dto::JobLabelItemsDto {
        names: items.names.iter().map(to_segment_dto).collect(),
        count: count_to_dto(items.count),
    }
}

fn items_from_dto(items: &dto::JobLabelItemsDto) -> Result<JobLabelItems, DomainError> {
    let count = count_from_dto(items.count);
    if items.names.len() > MAX_LABEL_NAMES || items.names.len() > count {
        let message = "A job label names more items than it may or has";
        return Err(DomainError::new(DomainErrorCode::ValidationError, message));
    }
    Ok(JobLabelItems {
        names: segments_from_dto(&items.names)?,
        count,
    })
}

#[cfg(test)]
mod tests {
    use fdash_contracts::{Contract as _, JobLabelDto, MAX_JOB_LABEL_NAMES, Wire as _};
    use fdash_domain::{EntryName, JobLabel, JobLabelItems, MAX_LABEL_NAMES, VfsPath};
    use fdash_json::Json;

    use super::{label_from_dto, label_to_dto};

    fn items(names: &[&[u8]], count: usize) -> JobLabelItems {
        let names = names.iter().map(|name| EntryName::from_bytes(name));
        JobLabelItems {
            names: names.collect::<Result<_, _>>().unwrap(),
            count,
        }
    }

    #[test]
    fn the_contract_and_the_domain_name_as_many_items() {
        assert_eq!(MAX_JOB_LABEL_NAMES, super::count_to_dto(MAX_LABEL_NAMES));
    }

    #[test]
    fn every_label_survives_the_wire() {
        let target = VfsPath::parse_text("/work/dst").unwrap();
        let odd = EntryName::from_bytes(b"b\xff").unwrap();
        for label in [
            JobLabel::Copy {
                items: items(&[b"a.txt"], 1),
                target: None,
            },
            JobLabel::Move {
                items: items(&[b"a", b"b\xff"], 12),
                target: Some(target.clone()),
            },
            JobLabel::Delete {
                items: items(&[], 3),
            },
            JobLabel::Rename {
                items: items(&[b"a.txt"], 1),
                new_name: odd.clone(),
            },
            JobLabel::Download {
                items: items(&[b"a"], 1),
                file_name: odd,
            },
            JobLabel::NewFolder {
                items: items(&[b"x"], 1),
                target: target.clone(),
            },
            JobLabel::Upload {
                items: items(&[b"x"], 1),
                target,
            },
            JobLabel::Plugin {
                plugin_id: "archive-zip".to_owned(),
                command_id: Some("archive-zip.unpack".to_owned()),
                title: "Unpack backup.zip".into(),
                items: None,
            },
            JobLabel::Plugin {
                plugin_id: "checksum".to_owned(),
                command_id: None,
                title: "SHA-256".into(),
                items: Some(items(&[b"a"], 1)),
            },
            JobLabel::Text {
                text: "Copy \"a.txt\" to /work/dst".into(),
            },
        ] {
            let text = label_to_dto(&label).to_json_text();
            let read = JobLabelDto::parse(Json::parse(&text).unwrap()).unwrap();
            assert_eq!(label_from_dto(&read), Ok(label));
        }
    }

    #[test]
    fn more_names_than_items_and_invalid_names_are_refused() {
        for text in [
            r#"{"kind":"delete","items":{"names":["a","b"],"count":1}}"#,
            r#"{"kind":"delete","items":{"names":["."],"count":1}}"#,
        ] {
            let label = JobLabelDto::parse(Json::parse(text).unwrap()).unwrap();
            assert!(label_from_dto(&label).is_err(), "{text}");
        }
    }
}
