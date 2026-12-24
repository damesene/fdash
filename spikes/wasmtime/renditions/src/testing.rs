//! The parts of the plugin as a component for the tests of its JavaScript twin: the file and the codec are the test's.

wit_bindgen::generate!({ path: "wit", world: "testing" });

use base64::Engine as _;
use exports::fdash::renditions_testing::parts::{Failure, Guest, ImageHeader, Made, Pixels};
use fdash::renditions_testing::host::{self, Rendered};

use crate::header::{self, Format};
use crate::image::{self, Ask, Codec, Decode, Refusal, Source};
use crate::{render, resize};

struct Testing;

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
        let bytes = host::read(self.number, offset, length).await;
        into.extend(bytes.map_err(Failure::Source)?);
        Ok(())
    }
}

impl Codec for Image {
    type Made = Rendered;

    async fn render(&self, decode: Decode) -> Result<Rendered, String> {
        let decode = host::Decode {
            input: decode.input,
            max_edge: decode.max_edge,
            orientation: decode.orientation,
            embedded: decode.embedded,
        };
        host::codec(self.number, decode).await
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

impl Guest for Testing {
    async fn render(image: u32, size: u64, max_edge: u32, webp: bool) -> Result<Made, Failure> {
        let image = Image {
            number: image,
            size,
        };
        let (made, (source_width, source_height)) =
            image::render(&image, &image, Ask { webp, max_edge }).await?;
        let small = &made.small;
        let hash =
            thumbhash::rgba_to_thumb_hash(small.width as usize, small.height as usize, &small.data);
        Ok(Made {
            bytes: made.bytes,
            width: made.width,
            height: made.height,
            source_width,
            source_height,
            hash: base64(hash),
        })
    }

    fn sniff(head: Vec<u8>) -> Option<String> {
        header::sniff(&head).map(name)
    }

    fn read_header(head: Vec<u8>) -> Option<ImageHeader> {
        let header = header::read(&head)?;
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
            rgba: pixels.data,
        };
        let upright = render::upright(pixels, orientation);
        Pixels {
            width: upright.width,
            height: upright.height,
            data: upright.rgba,
        }
    }

    fn fit(width: u32, height: u32, edge: u32) -> (u32, u32) {
        resize::fit(width, height, edge)
    }

    fn base64(data: Vec<u8>) -> String {
        base64(data)
    }
}

export!(Testing);
