//! Health, the caller and the roots.

use std::future::{Ready, ready};

use fdash_contracts::{HealthResponse, ListRootsResponse, MeResponseDto, MeResponseLimits};

use super::Handled;
use crate::dispatch::{Context, Input, Reply};
use crate::mapping::to_root_dto;

pub(super) fn health(api: &Context, _: Input) -> Ready<Handled> {
    let version = api.version.as_str().into();
    ready(Ok(Reply::new(HealthResponse { version })))
}

#[expect(
    clippy::needless_pass_by_value,
    reason = "every handler has this signature"
)]
pub(super) fn me(api: &Context, input: Input) -> Ready<Handled> {
    ready(caller(api, &input))
}

fn caller(api: &Context, input: &Input) -> Handled {
    let caller = input.caller()?;
    Ok(Reply::new(MeResponseDto {
        id: caller.id.to_string(),
        display_name: caller.display_name.as_str().into(),
        limits: MeResponseLimits {
            max_upload_file_bytes: api.max_upload_bytes,
        },
    }))
}

pub(super) async fn list_roots(api: &Context, input: Input) -> Handled {
    let roots = api.use_cases.list_roots.execute(input.caller()?).await;
    let roots = roots.iter().map(to_root_dto).collect();
    Ok(Reply::new(ListRootsResponse { roots }))
}
