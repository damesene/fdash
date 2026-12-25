//! The parts of the plugin for their tests in JavaScript (`tooling/rust-plugins/tests/renditions/parts.ts`). The file
//! and the codec are the test's.

use base64::Engine as _;
use fdash_plugin_parts::{Answer, Bytes, answer, answered, arguments, ask, export_parts, ready};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::header::{self, Format};
use crate::image::{self, Ask, Codec, Decode, Refusal, Source};
use crate::{render, resize};

export_parts!(run);

#[derive(Serialize)]
#[serde(tag = "tag", content = "val", rename_all = "kebab-case")]
enum Failure {
    Unsupported(String),
    InvalidInput(String),
    /// A read of the file failed; the test keeps its error.
    Source,
}

#[derive(Serialize, Deserialize)]
struct Pixels {
    width: u32,
    height: u32,
    data: Bytes,
}

#[derive(Serialize)]
struct ImageHeader {
    format: String,
    width: u32,
    height: u32,
    orientation: u16,
    thumbnail: Option<(u32, u32)>,
}

/// What the codec of the test makes.
#[derive(Deserialize)]
struct Rendered {
    bytes: Bytes,
    width: u32,
    height: u32,
    small: Pixels,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Made {
    bytes: Bytes,
    width: u32,
    height: u32,
    source_width: u32,
    source_height: u32,
    hash: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Ordered {
    input: Bytes,
    max_edge: u32,
    orientation: u16,
    embedded: bool,
}

struct Image {
    number: u32,
    size: u64,
}

impl From<Refusal> for Failure {
    fn from(refusal: Refusal) -> Self {
        match refusal {
            Refusal::Unsupported(why) => Self::Unsupported(why.to_owned()),
            Refusal::InvalidInput(why) => Self::InvalidInput(why),
        }
    }
}

impl Source for Image {
    type Error = Failure;

    fn size(&self) -> u64 {
        self.size
    }

    async fn read(&self, offset: u64, length: u64, into: &mut Vec<u8>) -> Result<(), Failure> {
        let bytes = ask::<Bytes>("read", (self.number, offset, length));
        into.extend(bytes.map_err(|_| Failure::Source)?.0);
        Ok(())
    }
}

impl Codec for Image {
    type Made = Rendered;

    async fn render(&self, decode: Decode) -> Result<Rendered, String> {
        let decode = Ordered {
            input: Bytes(decode.input),
            max_edge: decode.max_edge,
            orientation: decode.orientation,
            embedded: decode.embedded,
        };
        ask("codec", (self.number, decode))
            .map_err(|why: Value| why.as_str().unwrap_or_default().to_owned())
    }
}

fn base64(data: impl AsRef<[u8]>) -> String {
    base64::engine::general_purpose::STANDARD.encode(data)
}

fn name(format: Format) -> String {
    let name = match format {
        Format::Jpeg => "jpeg",
        Format::Png => "png",
        Format::Webp => "webp",
    };
    name.to_owned()
}

fn render(image: Image, max_edge: u32, webp: bool) -> Result<Made, Failure> {
    let made = ready(image::render(&image, &image, Ask { webp, max_edge }));
    let (made, (source_width, source_height)) = made?;
    let small = &made.small;
    let hash =
        thumbhash::rgba_to_thumb_hash(small.width as usize, small.height as usize, &small.data.0);
    Ok(Made {
        bytes: made.bytes,
        width: made.width,
        height: made.height,
        source_width,
        source_height,
        hash: base64(hash),
    })
}

fn read_header(head: &[u8]) -> Option<ImageHeader> {
    let header = header::read(head)?;
    let thumbnail = header.thumbnail;
    Some(ImageHeader {
        format: name(header.format),
        width: header.width,
        height: header.height,
        orientation: header.orientation,
        thumbnail: thumbnail.map(|(at, length)| (at as u32, length as u32)),
    })
}

fn orient(pixels: Pixels, orientation: u16) -> Pixels {
    let pixels = render::Pixels {
        width: pixels.width,
        height: pixels.height,
        rgba: pixels.data.0,
    };
    let upright = render::upright(pixels, orientation);
    Pixels {
        width: upright.width,
        height: upright.height,
        data: Bytes(upright.rgba),
    }
}

/// Calls the function a test names.
fn run(function: &str, given: Value) -> Answer {
    match function {
        "render" => {
            let (number, size, max_edge, webp): (u32, u64, u32, bool) = arguments(given);
            answered(render(Image { number, size }, max_edge, webp))
        }
        "sniff" => {
            let (head,): (Bytes,) = arguments(given);
            Ok(answer(header::sniff(&head.0).map(name)))
        }
        "readHeader" => {
            let (head,): (Bytes,) = arguments(given);
            Ok(answer(read_header(&head.0)))
        }
        "orient" => {
            let (pixels, orientation): (Pixels, u16) = arguments(given);
            Ok(answer(orient(pixels, orientation)))
        }
        "fit" => {
            let (width, height, edge): (u32, u32, u32) = arguments(given);
            Ok(answer(resize::fit(width, height, edge)))
        }
        "base64" => {
            let (data,): (Bytes,) = arguments(given);
            Ok(answer(base64(data.0)))
        }
        _ => unreachable!("no function {function}"),
    }
}
