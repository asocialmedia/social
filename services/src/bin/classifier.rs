#![forbid(unsafe_code)]
use anyhow::{Result, ensure};
use asm_services::{Permit, error, number, protected, serve, token};
use axum::{
    Extension, Json, Router,
    extract::{Request, State},
    http::{StatusCode as Code, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use image::{DynamicImage, ImageDecoder, ImageFormat};
use ort::{session::Session, value::TensorRef};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    env,
    io::Cursor,
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering::Relaxed},
    },
    time::Instant,
};
use tokio::sync::Mutex;

const MAX: usize = 4 * 1024 * 1024;
const HASH: &str = "8c28c49d9075f3ad15ebdc2961f02d5b3f99be944815b848b49c9f0e6f3fb689";
const LABELS: [&str; 3] = ["NSFL", "NSFW", "SFW"];
const AREA: usize = 224 * 224;
fn model() -> Value {
    json!({"sha256":HASH,"id":"OwenElliott/image-safety-classifier-xs","revision":"54f4560bd9c5ee92d45dc30418a8f8680e80de6d","preprocessing":"rgb-bilinear-stretch-nchw-float32-0-255-v1"})
}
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
fn preprocess(data: &[u8], pixels: &mut [f32]) -> Result<()> {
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
        FilterType, PixelType, ResizeAlg, ResizeOptions, Resizer,
        images::{Image, ImageRef},
    };
    let source = image.into_rgb8();
    let input = ImageRef::new(
        source.width(),
        source.height(),
        source.as_raw(),
        PixelType::U8x3,
    )?;
    let mut rgb = Image::new(224, 224, PixelType::U8x3);
    let options = ResizeOptions::new().resize_alg(ResizeAlg::Convolution(FilterType::Bilinear));
    Resizer::new().resize(&input, &mut rgb, &options)?;
    for (i, pixel) in rgb.buffer().as_chunks::<3>().0.iter().enumerate() {
        for channel in 0..3 {
            pixels[channel * AREA + i] = pixel[channel] as f32;
        }
    }
    Ok(())
}
struct Engine {
    session: Session,
    pixels: Vec<f32>,
}
impl Engine {
    fn predict(&mut self) -> Result<Value> {
        let tensor = TensorRef::from_array_view(([1usize, 3, 224, 224], self.pixels.as_slice()))?;
        let outputs = self.session.run(ort::inputs![tensor])?;
        let (_, scores) = outputs[0].try_extract_tensor::<f32>()?;
        ensure!(
            scores.len() == 3
                && scores.iter().all(|s| (0.0..=1.0).contains(s))
                && (scores.iter().sum::<f32>() - 1.).abs() <= 0.001,
            "invalid scores"
        );
        let winner = (1..3).fold(0, |best, i| if scores[i] > scores[best] { i } else { best });
        Ok(
            json!({"label":LABELS[winner],"probabilities":{"NSFL":scores[0],"NSFW":scores[1],"SFW":scores[2]},"model":model()}),
        )
    }
}
struct Service {
    engine: Arc<Mutex<Engine>>,
    limit: usize,
    threads: usize,
    waiting: AtomicUsize,
    completed: AtomicUsize,
    failed: AtomicUsize,
    rejected: AtomicUsize,
}
struct Waiting(Arc<Service>);
impl Drop for Waiting {
    fn drop(&mut self) {
        self.0.waiting.fetch_sub(1, Relaxed);
    }
}
async fn info(State(s): State<Arc<Service>>) -> Json<Value> {
    let mut m = model();
    let active = usize::from(s.engine.try_lock().is_err());
    let stats = json!({"inputSize":224,"bytes":13137569,"labels":LABELS,"maxImageBytes":MAX,"threads":s.threads,"queue":{"limit":s.limit,"active":active,"waiting":s.waiting.load(Relaxed)},"completed":s.completed.load(Relaxed),"failed":s.failed.load(Relaxed),"rejected":s.rejected.load(Relaxed)});
    m.as_object_mut()
        .unwrap()
        .extend(stats.as_object().unwrap().clone());
    Json(m)
}
async fn classify(
    State(s): State<Arc<Service>>,
    Extension(permit): Extension<Permit>,
    req: Request,
) -> Response {
    let start = Instant::now();
    let mime = req
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split(';').next());
    if !matches!(mime, Some("image/jpeg" | "image/png" | "image/webp")) {
        return error(Code::UNSUPPORTED_MEDIA_TYPE, "unsupported_media_type");
    }
    s.waiting.fetch_add(1, Relaxed);
    let waiting = Waiting(s.clone());
    let Ok(data) = axum::body::to_bytes(req.into_body(), MAX).await else {
        return error(Code::PAYLOAD_TOO_LARGE, "image_too_large");
    };
    if data.is_empty() {
        return error(Code::PAYLOAD_TOO_LARGE, "invalid_image_size");
    }
    let mut engine = s.engine.clone().lock_owned().await;
    drop(waiting);
    let queued = start.elapsed().as_secs_f64() * 1000.;
    let infer = move || {
        let _permit = permit;
        let decoding = Instant::now();
        if preprocess(&data, &mut engine.pixels).is_err() {
            s.rejected.fetch_add(1, Relaxed);
            return error(Code::UNPROCESSABLE_ENTITY, "invalid_image");
        }
        let decode_ms = decoding.elapsed().as_secs_f64() * 1000.;
        let inference = Instant::now();
        match engine.predict() {
            Ok(mut value) => {
                s.completed.fetch_add(1, Relaxed);
                value["timing"] = json!({
                    "queuedMs":queued,"decodeMs":decode_ms,
                    "inferenceMs":inference.elapsed().as_secs_f64()*1000.,
                    "totalMs":start.elapsed().as_secs_f64()*1000.
                });
                Json(value).into_response()
            }
            Err(_) => {
                s.failed.fetch_add(1, Relaxed);
                error(Code::INTERNAL_SERVER_ERROR, "inference_failed")
            }
        }
    };
    tokio::task::spawn_blocking(infer)
        .await
        .unwrap_or_else(|_| error(Code::INTERNAL_SERVER_ERROR, "inference_failed"))
}
#[tokio::main(worker_threads = 2)]
async fn main() -> Result<()> {
    let secret = token("CLASSIFIER_API_TOKEN")?;
    let limit = number("CLASSIFIER_QUEUE_LIMIT", 8, 16)?;
    let threads = number("CLASSIFIER_THREADS", 1, 2)?;
    let timeout = number("CLASSIFIER_REQUEST_TIMEOUT_MS", 15000, 30000)?;
    let data = std::fs::read(
        env::var("CLASSIFIER_MODEL_PATH").unwrap_or_else(|_| "apps/classifier/model.onnx".into()),
    )?;
    ensure!(
        data.len() == 13137569 && hex::encode(Sha256::digest(&data)) == HASH,
        "model checksum mismatch"
    );
    let environment = ort::init_from(env::var("ORT_DYLIB_PATH")?)?.build()?;
    let session = Session::builder(&environment)?
        .with_intra_threads(threads)
        .map_err(|e| anyhow::anyhow!(e.to_string()))?
        .with_inter_threads(1)
        .map_err(|e| anyhow::anyhow!(e.to_string()))?
        .with_intra_op_spinning(false)
        .map_err(|e| anyhow::anyhow!(e.to_string()))?
        .with_inter_op_spinning(false)
        .map_err(|e| anyhow::anyhow!(e.to_string()))?
        .commit_from_memory(&data)?;
    drop(data);
    ensure!(
        session.inputs().len() == 1 && session.outputs().len() == 1,
        "unexpected graph"
    );
    let mut engine = Engine {
        session,
        pixels: vec![0.; 3 * AREA],
    };
    engine.predict()?;
    let s = Arc::new(Service {
        engine: Arc::new(Mutex::new(engine)),
        limit,
        threads,
        waiting: 0.into(),
        completed: 0.into(),
        failed: 0.into(),
        rejected: 0.into(),
    });
    let routes = protected(
        Router::new().route("/v1/classify", post(classify)),
        &secret,
        limit + 1,
        timeout,
    )
    .merge(protected(
        Router::new().route("/v1/model", get(info)),
        &secret,
        8,
        1000,
    ));
    serve(routes.with_state(s), 3014, "classifier").await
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
