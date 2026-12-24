//! Counterpart of `packages/core-api/src/handlers/rendition-handlers.ts`: hints for listed files
//! (ADR-0034, API 5.3.0). The renditions themselves are a stream route.

use fdash_application::use_cases::{
    FileHint, FileHintRequest, ProbedType, RenditionFacts, RenditionHint, RenditionLink,
};
use fdash_contracts::{
    FileHintDto, FileHintsBody, FileHintsBodyItemsItem, FileHintsResponse, PixelSizeDto,
    PlaceholderDto, RenditionHintDto, RenditionHintState,
};
use fdash_domain::{DomainError, PixelSize};

use super::Handled;
use crate::dispatch::{Context, Input, Reply};
use crate::wire::from_path_dto;

pub(super) async fn file_hints(api: &Context, mut input: Input) -> Handled {
    let body: FileHintsBody = input.body()?;
    let items = body.items.iter().map(request_from_dto);
    let items = items.collect::<Result<Vec<_>, _>>()?;
    #[expect(
        clippy::cast_precision_loss,
        reason = "the contract allows whole pixels only"
    )]
    let edge = body.edge as f64;
    let files = &api.use_cases.get_file_hints;
    let hints = files.execute(input.caller()?, &items, edge).await?;
    let items = hints.into_iter().map(hint_to_dto).collect();
    Ok(Reply::new(FileHintsResponse { items }))
}

fn request_from_dto(item: &FileHintsBodyItemsItem) -> Result<FileHintRequest, DomainError> {
    Ok(FileHintRequest {
        path: from_path_dto(&item.path)?,
        probe: item.probe == Some(true),
        any_type: item.any_type == Some(true),
        rendition: item.rendition == Some(true),
        facts: item.facts == Some(true),
    })
}

fn hint_to_dto(hint: FileHint) -> FileHintDto {
    FileHintDto {
        content_type: hint.content_type.map(|probed| match probed {
            ProbedType::Known(content_type) => Some(content_type.into()),
            ProbedType::Unknown => None,
        }),
        rendition: hint.rendition.map(rendition_to_dto),
        error: hint.error.map(|error| error.as_str().into()),
    }
}

fn rendition_to_dto(hint: RenditionHint) -> RenditionHintDto {
    let without_link = |state, edge: Option<u32>| RenditionHintDto {
        state,
        token: None,
        placeholder: None,
        pixel_size: None,
        edge: edge.map(u64::from),
    };
    match hint {
        RenditionHint::Ready(link) => link_to_dto(RenditionHintState::Ready, link),
        RenditionHint::Available(link) => link_to_dto(RenditionHintState::Available, link),
        RenditionHint::Failed { edge } => without_link(RenditionHintState::Failed, Some(edge)),
        RenditionHint::None => without_link(RenditionHintState::None, None),
    }
}

fn link_to_dto(state: RenditionHintState, link: RenditionLink) -> RenditionHintDto {
    let RenditionFacts {
        placeholder,
        pixel_size,
    } = link.facts;
    RenditionHintDto {
        state,
        token: Some(link.token.into()),
        placeholder: placeholder.map(|placeholder| PlaceholderDto {
            format: placeholder.format,
            value: placeholder.value,
        }),
        pixel_size: pixel_size.map(|PixelSize { width, height }| PixelSizeDto {
            width: width.into(),
            height: height.into(),
        }),
        edge: Some(link.edge.into()),
    }
}
