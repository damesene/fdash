//! Counterpart of `packages/adapters-node/src/plugins/rendition-calls.ts`.

use std::time::Duration;

use fdash_application::ports::{GuestBytes, Placeholder, PluginRendition, Render};
use fdash_contracts::plugin_runtime::{
    self as runtime, RasterFormat, RenditionRequest, RenditionsRenderParams,
};
use fdash_domain::{DomainError, PixelSize, RenditionFormat, UserIdentity};

use super::PluginProcess;
use super::mapping::{plugin_error, to_runtime_segment};
use super::plugin_process::Answered;
use super::stream_bytes::stream_bytes;

/// Longest placeholder value kept (a `ThumbHash` is about 25 bytes, 36 in base64).
const MAX_PLACEHOLDER: usize = 256;
const MAX_PLACEHOLDER_FORMAT: usize = 32;
/// Largest edge a plugin may claim for its image.
const MAX_DIMENSION: u32 = 65_535;

impl PluginProcess {
    /// `renditions.render` (WIT `renditions`, ADR-0034): the file is served to the plugin's
    /// `source.read` under the call's source id while the call runs, the answer is checked (an accepted
    /// format, sane dimensions, a short placeholder) and its image comes as the plugin's stream.
    pub(super) async fn render(
        &self,
        render: Render,
        caller: &UserIdentity,
        limit: Duration,
    ) -> Result<PluginRendition, DomainError> {
        let source = render.source.id;
        self.remember_mount(source, render.source.source);
        let _served = ServedSource {
            process: self,
            source,
        };
        let request = RenditionRequest {
            rendition_id: render.rendition_id.into(),
            source,
            source_name: to_runtime_segment(&render.source_name),
            source_size: render.source_size,
            max_edge: render.max_edge.into(),
            formats: render.formats.iter().copied().map(raster).collect(),
        };
        let params = |call| RenditionsRenderParams { call, request };
        let answered = self
            .call_with_stream(caller, Some(limit), params, |made| Some(made.bytes))
            .await?;
        self.checked(answered, &render.formats).map_err(|reason| {
            let message = format!("The plugin answered an invalid rendition: {reason}");
            plugin_error(message, self.plugin_id())
        })
    }

    fn checked(
        &self,
        answered: Answered<runtime::Rendition>,
        accepted: &[RenditionFormat],
    ) -> Result<PluginRendition, String> {
        let made = answered.value;
        let stream = answered.stream.ok_or("no image")?;
        let mut formats = accepted.iter().copied();
        let format = formats
            .find(|format| raster(*format) == made.format)
            .ok_or_else(|| format!("format {}", made.format.as_str()))?;
        let size = pixel_size(made.width, made.height).ok_or("dimensions")?;
        // Any size up to the limit: the plugin read it from the file, the core only passes it on.
        let source_size = made
            .source_size
            .map(|size| pixel_size(size.width, size.height).ok_or("source size"))
            .transpose()?;
        let placeholder = made.placeholder.map(|placeholder| {
            let fits = placeholder.value.units().count() <= MAX_PLACEHOLDER
                && placeholder.format.units().count() <= MAX_PLACEHOLDER_FORMAT;
            fits.then_some(Placeholder {
                format: placeholder.format,
                value: placeholder.value,
            })
            .ok_or("placeholder")
        });
        Ok(PluginRendition {
            format,
            size,
            source_size,
            placeholder: placeholder.transpose()?,
            bytes: GuestBytes(stream_bytes(stream, self.plugin_id())),
        })
    }
}

/// Serves a file until the call that needs it has ended or is given up.
struct ServedSource<'a> {
    process: &'a PluginProcess,
    source: u64,
}

impl Drop for ServedSource<'_> {
    fn drop(&mut self) {
        self.process.forget_mount(self.source);
    }
}

fn raster(format: RenditionFormat) -> RasterFormat {
    match format {
        RenditionFormat::Webp => RasterFormat::Webp,
        RenditionFormat::Jpeg => RasterFormat::Jpeg,
        RenditionFormat::Png => RasterFormat::Png,
    }
}

fn pixel_size(width: u64, height: u64) -> Option<PixelSize> {
    let edge = |edge| {
        let edge = u32::try_from(edge).ok();
        edge.filter(|edge| (1..=MAX_DIMENSION).contains(edge))
    };
    Some(PixelSize {
        width: edge(width)?,
        height: edge(height)?,
    })
}
