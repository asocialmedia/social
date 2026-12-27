pub mod promotion;
use anyhow::{Result, ensure};
use image::{DynamicImage, ImageDecoder, ImageFormat};
use std::io::Cursor;
pub const AREA: usize = 224 * 224;
fn decode(mut decoder: impl ImageDecoder) -> Result<DynamicImage> {
    let (w, h) = decoder.dimensions();
    ensure!(
        w <= 8192
            && h <= 8192
            && u64::from(w) * u64::from(h) <= 16_000_000
            && decoder.total_bytes() <= 64_000_000,
        "image dimensions"
    );
    let orientation = decoder.orientation()?;
    let mut image = DynamicImage::from_decoder(decoder)?;
    image.apply_orientation(orientation);
    Ok(image)
}
fn decode_jpeg(data: &[u8]) -> Result<DynamicImage> {
    use turbojpeg::{Colorspace, Decompressor, ScalingFactor};
    let mut decoder = image::codecs::jpeg::JpegDecoder::new(Cursor::new(data))?;
    let (w, h) = decoder.dimensions();
    ensure!(
        w <= 8192 && h <= 8192 && u64::from(w) * u64::from(h) <= 16_000_000,
        "image dimensions"
    );
    // Keep two source samples per model pixel and avoid changing the small-image path.
    let factor = match w.min(h) {
        3584.. => ScalingFactor::ONE_EIGHTH,
        1792.. => ScalingFactor::ONE_QUARTER,
        896.. => ScalingFactor::ONE_HALF,
        _ => return decode(decoder),
    };
    let mut jpeg = Decompressor::new()?;
    let header = jpeg.read_header(data)?;
    ensure!(
        (header.width, header.height) == (w as usize, h as usize),
        "inconsistent JPEG dimensions"
    );
    if header.is_lossless || matches!(header.colorspace, Colorspace::CMYK | Colorspace::YCCK) {
        return decode(decoder);
    }
    let orientation = decoder.orientation()?;
    drop(decoder);
    jpeg.set_scaling_factor(factor)?;
    let scaled = header.scaled(factor);
    let mut output = turbojpeg::Image {
        width: scaled.width,
        height: scaled.height,
        pitch: 3 * scaled.width,
        format: turbojpeg::PixelFormat::RGB,
        pixels: vec![0; 3 * scaled.width * scaled.height],
    };
    jpeg.decompress(data, output.as_deref_mut())?;
    let pixels =
        image::RgbImage::from_raw(scaled.width as u32, scaled.height as u32, output.pixels)
            .ok_or_else(|| anyhow::anyhow!("invalid JPEG buffer"))?;
    let mut image = DynamicImage::ImageRgb8(pixels);
    image.apply_orientation(orientation);
    Ok(image)
}
pub struct Preprocessor {
    resizer: fast_image_resize::Resizer,
    rgb: fast_image_resize::images::Image<'static>,
}
impl Default for Preprocessor {
    fn default() -> Self {
        Self {
            resizer: fast_image_resize::Resizer::new(),
            rgb: fast_image_resize::images::Image::new(
                224,
                224,
                fast_image_resize::PixelType::U8x3,
            ),
        }
    }
}
impl Preprocessor {
    pub fn process(&mut self, data: &[u8], pixels: &mut [f32]) -> Result<()> {
        ensure!(pixels.len() == 3 * AREA, "invalid tensor length");
        let cursor = Cursor::new(data);
        let image = match image::guess_format(data)? {
            ImageFormat::Jpeg => decode_jpeg(data)?,
            ImageFormat::Png => {
                let decoder = image::codecs::png::PngDecoder::new(cursor)?;
                ensure!(!decoder.is_apng()?, "animation");
                decode(decoder)?
            }
            ImageFormat::WebP => {
                let decoder = image::codecs::webp::WebPDecoder::new(cursor)?;
                ensure!(!decoder.has_animation(), "animation");
                decode(decoder)?
            }
            _ => anyhow::bail!("unsupported"),
        };
        use fast_image_resize::{
            FilterType, PixelType, ResizeAlg, ResizeOptions, images::ImageRef,
        };
        let source = image.into_rgb8();
        let input = ImageRef::new(
            source.width(),
            source.height(),
            source.as_raw(),
            PixelType::U8x3,
        )?;

        let options = ResizeOptions::new().resize_alg(ResizeAlg::Convolution(FilterType::Bilinear));
        self.resizer.resize(&input, &mut self.rgb, &options)?;
        for (i, pixel) in self.rgb.buffer().as_chunks::<3>().0.iter().enumerate() {
            for channel in 0..3 {
                pixels[channel * AREA + i] = pixel[channel] as f32;
            }
        }
        Ok(())
    }
}
pub fn preprocess(data: &[u8], pixels: &mut [f32]) -> Result<()> {
    Preprocessor::default().process(data, pixels)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rgb_channels_are_planar_and_unscaled() {
        let mut image = Cursor::new(Vec::new());
        let sample = image::RgbaImage::from_pixel(4, 2, image::Rgba([1, 127, 255, 0]));
        sample.write_to(&mut image, ImageFormat::Png).unwrap();
        let mut pixels = vec![0.; 3 * AREA];
        preprocess(image.get_ref(), &mut pixels).unwrap();
        assert_eq!(
            [pixels[0], pixels[AREA], pixels[3 * AREA - 1]],
            [1., 127., 255.]
        );
    }
    #[test]
    fn rejects_extreme_aspect_ratios_before_resizing() {
        let mut image = Cursor::new(Vec::new());
        image::RgbImage::new(8193, 1)
            .write_to(&mut image, ImageFormat::Png)
            .unwrap();
        assert!(preprocess(image.get_ref(), &mut vec![0.; 3 * AREA]).is_err());
    }
    #[test]
    fn scaled_decode_rounds_up_and_checks_original_dimensions() {
        for (w, h, expected) in [
            (641, 480, Some((641, 480))),
            (897, 899, Some((449, 450))),
            (1801, 1793, Some((451, 449))),
            (3585, 3587, Some((449, 449))),
            (4001, 4000, None),
        ] {
            let mut jpeg = Cursor::new(Vec::new());
            image::RgbImage::new(w, h)
                .write_to(&mut jpeg, ImageFormat::Jpeg)
                .unwrap();
            assert_eq!(
                decode_jpeg(jpeg.get_ref())
                    .ok()
                    .map(|img| (img.width(), img.height())),
                expected
            );
        }
    }
    #[test]
    fn reused_preprocessor_clears_pixels_between_different_inputs() {
        let mut prep = Preprocessor::default();
        let mut pixels = vec![0.; 3 * AREA];
        for (w, h, value) in [(512, 300, 255), (120, 90, 0), (320, 400, 111)] {
            let mut image = Cursor::new(Vec::new());
            image::RgbImage::from_pixel(w, h, image::Rgb([value; 3]))
                .write_to(&mut image, ImageFormat::Png)
                .unwrap();
            prep.process(image.get_ref(), &mut pixels).unwrap();
            let mut fresh = vec![0.; 3 * AREA];
            preprocess(image.get_ref(), &mut fresh).unwrap();
            assert_eq!(pixels, fresh);
            assert!(prep.process(b"bad", &mut pixels).is_err());
        }
    }
    #[test]
    fn invalid_images_are_rejected() {
        for bytes in [
            b"not an image".as_slice(),
            b"GIF89a",
            b"\xff\xd8\xff",
            b"RIFF1234WEBP",
        ] {
            assert!(preprocess(bytes, &mut vec![0.; 3 * AREA]).is_err());
        }
    }
}
