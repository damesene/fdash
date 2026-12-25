//! The component of the plugin.

use base64::Engine as _;
use fdash_plugin_sdk::renditions::{
    PixelSize, Placeholder, RasterFormat, Rendition, RenditionRequest, Renditions,
};
use fdash_plugin_sdk::types::{CallInfo, ErrorCode, PluginError};
use fdash_plugin_sdk::{Outgoing, failure, source};

use crate::image::{self, Ask, Codec, Decode, Refusal, Source};
use crate::render::{Rendered, render};

struct Plugin;

/// Its id in the manifest.
const RENDITION: &str = "image";

impl From<Refusal> for PluginError {
    fn from(refusal: Refusal) -> Self {
        match refusal {
            Refusal::Unsupported(why) => failure(ErrorCode::Unsupported, why),
            Refusal::InvalidInput(why) => failure(ErrorCode::InvalidInput, why),
        }
    }
}

struct File {
    call: u32,
    mount: u32,
    size: u64,
}

impl Source for File {
    type Error = PluginError;

    fn size(&self) -> u64 {
        self.size
    }

    async fn read(&self, offset: u64, length: u64, into: &mut Vec<u8>) -> Result<(), PluginError> {
        let stream = source::read(self.call, self.mount, offset, length).await?;
        stream.append_to(into).await
    }
}

struct Codecs;

impl Codec for Codecs {
    type Made = Rendered;

    async fn render(&self, decode: Decode) -> Result<Rendered, String> {
        render(
            decode.input,
            decode.format,
            decode.max_edge,
            decode.orientation,
        )
        .map_err(|error| error.to_string())
    }
}

impl fdash_plugin_sdk::Plugin for Plugin {
    const REQUIRES: &'static [&'static str] = &["renditions"];
}

impl Renditions for Plugin {
    async fn render(call: CallInfo, request: RenditionRequest) -> Result<Rendition, PluginError> {
        if request.rendition_id != RENDITION {
            let message = format!("Unknown rendition '{}'", request.rendition_id);
            return Err(failure(ErrorCode::Unsupported, message));
        }
        let ask = Ask {
            webp: request.formats.contains(&RasterFormat::Webp),
            max_edge: request.max_edge,
        };
        let file = File {
            call: call.id,
            mount: request.source,
            size: request.source_size,
        };
        let (rendered, (width, height)) = image::render(&file, &Codecs, ask).await?;
        let stream = Outgoing::open(call.id).await?;
        let bytes = stream.id();
        stream.write(rendered.webp).await?;
        stream.finish().await?;
        Ok(Rendition {
            format: RasterFormat::Webp,
            width: rendered.width,
            height: rendered.height,
            source_size: Some(PixelSize { width, height }),
            placeholder: Some(Placeholder {
                format: "thumbhash".to_owned(),
                value: base64::engine::general_purpose::STANDARD.encode(&rendered.hash),
            }),
            bytes,
        })
    }
}

fdash_plugin_sdk::export!(Plugin: renditions);
