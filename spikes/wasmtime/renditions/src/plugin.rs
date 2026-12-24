//! The component of the plugin.

wit_bindgen::generate!({
    inline: r#"
        package fdash:thumbnails;

        world thumbnails {
            include fdash:plugin/base@0.5.0;
            export fdash:plugin/renditions@0.5.0;
        }
    "#,
    path: "../../../packages/contracts/wit",
    world: "fdash:thumbnails/thumbnails",
    generate_all,
});

use base64::Engine as _;
use exports::fdash::plugin::lifecycle::{self, Activation, HelloReply, HostHello};
use exports::fdash::plugin::renditions::{
    self, PixelSize, Placeholder, RasterFormat, Rendition, RenditionRequest,
};
use fdash::plugin::types::{CallInfo, ErrorCode, PluginError};
use fdash::plugin::{bytes, source};

use crate::image::{self, Ask, Codec, Decode, Refusal, Source};
use crate::render::{Rendered, render};

const PIECE: u32 = 1 << 20;

struct Plugin;

fn failed(code: ErrorCode, message: String) -> PluginError {
    PluginError {
        code,
        message,
        details: None,
    }
}

impl From<Refusal> for PluginError {
    fn from(refusal: Refusal) -> Self {
        match refusal {
            Refusal::Unsupported(why) => failed(ErrorCode::Unsupported, why.to_owned()),
            Refusal::InvalidInput(why) => failed(ErrorCode::InvalidInput, why),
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
        loop {
            let piece = bytes::read(stream, PIECE).await?;
            if piece.is_empty() {
                return Ok(());
            }
            into.extend_from_slice(&piece);
        }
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

impl lifecycle::Guest for Plugin {
    async fn hello(_hello: HostHello) -> Result<HelloReply, PluginError> {
        Ok(HelloReply {
            sdk_version: "0.5.0".to_owned(),
            requires: vec!["renditions".to_owned()],
            uses: Vec::new(),
        })
    }

    async fn activate(_activation: Activation) -> Result<(), PluginError> {
        Ok(())
    }

    async fn deactivate() -> Result<(), PluginError> {
        Ok(())
    }
}

impl renditions::Guest for Plugin {
    async fn render(call: CallInfo, request: RenditionRequest) -> Result<Rendition, PluginError> {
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
        let stream = bytes::open(call.id).await?;
        bytes::write(stream, rendered.webp).await?;
        bytes::finish(stream).await?;
        Ok(Rendition {
            format: RasterFormat::Webp,
            width: rendered.width,
            height: rendered.height,
            source_size: Some(PixelSize { width, height }),
            placeholder: Some(Placeholder {
                format: "thumbhash".to_owned(),
                value: base64::engine::general_purpose::STANDARD.encode(&rendered.hash),
            }),
            bytes: stream,
        })
    }
}

export!(Plugin);
