use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};

use anyhow::Result;
use image::{imageops::FilterType, DynamicImage, GrayImage};
use image_compare::{Algorithm, Metric};

const PREPARED_WIDTH: u32 = 320;
const PREPARED_HEIGHT: u32 = 180;

#[derive(Debug, Clone)]
pub struct FrameDiffConfig {
    pub enabled: bool,
    pub threshold: f64,
    pub force_ocr_every_frames: u32,
}

impl Default for FrameDiffConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            threshold: 0.003,
            force_ocr_every_frames: 8,
        }
    }
}

#[derive(Debug, Clone)]
pub struct FrameDecision {
    pub should_process: bool,
    pub score: Option<f64>,
    pub reason: &'static str,
}

struct PreparedFrame {
    hash: u64,
    gray: GrayImage,
}

pub struct FrameDiffGate {
    config: FrameDiffConfig,
    previous: Option<PreparedFrame>,
    frames_since_ocr: u32,
}

impl FrameDiffGate {
    pub fn new(config: FrameDiffConfig) -> Self {
        Self {
            config,
            previous: None,
            frames_since_ocr: 0,
        }
    }

    pub fn evaluate(&mut self, image: &DynamicImage) -> FrameDecision {
        let prepared = prepare_frame(image);

        if !self.config.enabled {
            self.previous = Some(prepared);
            self.frames_since_ocr = 0;
            return FrameDecision {
                should_process: true,
                score: None,
                reason: "frame_diff_disabled",
            };
        }

        if self.previous.is_none() {
            self.previous = Some(prepared);
            self.frames_since_ocr = 0;
            return FrameDecision {
                should_process: true,
                score: Some(1.0),
                reason: "first_frame",
            };
        }

        let previous = self.previous.as_ref().expect("previous frame exists");
        let score_result = compare_prepared(previous, &prepared);

        let force_hit = self.config.force_ocr_every_frames > 0
            && self.frames_since_ocr.saturating_add(1) >= self.config.force_ocr_every_frames;

        let (should_process, score, reason) = match score_result {
            Ok(score) if force_hit => (true, Some(score), "force_interval"),
            Ok(score) if score >= self.config.threshold => (true, Some(score), "changed"),
            Ok(score) => (false, Some(score), "below_threshold"),
            Err(_) if force_hit => (true, None, "force_interval"),
            Err(_) => {
                // If comparison fails, process the frame so we never miss OCR.
                (true, None, "compare_error")
            }
        };

        self.previous = Some(prepared);
        if should_process {
            self.frames_since_ocr = 0;
        } else {
            self.frames_since_ocr = self.frames_since_ocr.saturating_add(1);
        }

        FrameDecision {
            should_process,
            score,
            reason,
        }
    }
}

fn prepare_frame(image: &DynamicImage) -> PreparedFrame {
    let gray = image.to_luma8();
    let fixed = DynamicImage::ImageLuma8(gray)
        .resize_exact(PREPARED_WIDTH, PREPARED_HEIGHT, FilterType::Triangle)
        .to_luma8();

    let mut hasher = DefaultHasher::new();
    fixed.as_raw().hash(&mut hasher);

    PreparedFrame {
        hash: hasher.finish(),
        gray: fixed,
    }
}

fn compare_prepared(previous: &PreparedFrame, current: &PreparedFrame) -> Result<f64> {
    if previous.hash == current.hash {
        return Ok(0.0);
    }

    let histogram = image_compare::gray_similarity_histogram(
        Metric::Hellinger,
        &previous.gray,
        &current.gray,
    )?;
    let ssim = image_compare::gray_similarity_structure(
        &Algorithm::MSSIMSimple,
        &previous.gray,
        &current.gray,
    )?
    .score;

    let ssim_diff = 1.0 - ssim;
    Ok((histogram + ssim_diff) / 2.0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{DynamicImage, ImageBuffer, Rgba};

    fn solid_frame(value: u8) -> DynamicImage {
        let img = ImageBuffer::from_fn(640, 360, |_x, _y| Rgba([value, value, value, 255]));
        DynamicImage::ImageRgba8(img)
    }

    #[test]
    fn first_frame_is_processed() {
        let mut gate = FrameDiffGate::new(FrameDiffConfig::default());
        let frame = solid_frame(0);
        let decision = gate.evaluate(&frame);

        assert!(decision.should_process);
        assert_eq!(decision.reason, "first_frame");
    }

    #[test]
    fn identical_frames_skip_until_force_interval() {
        let mut gate = FrameDiffGate::new(FrameDiffConfig {
            enabled: true,
            threshold: 0.01,
            force_ocr_every_frames: 3,
        });
        let frame = solid_frame(64);

        assert!(gate.evaluate(&frame).should_process);

        let second = gate.evaluate(&frame);
        assert!(!second.should_process);

        let third = gate.evaluate(&frame);
        assert!(!third.should_process);

        let fourth = gate.evaluate(&frame);
        assert!(fourth.should_process);
        assert_eq!(fourth.reason, "force_interval");
    }

    #[test]
    fn changed_frame_processes() {
        let mut gate = FrameDiffGate::new(FrameDiffConfig {
            enabled: true,
            threshold: 0.006,
            force_ocr_every_frames: 100,
        });

        let dark = solid_frame(0);
        let bright = solid_frame(255);

        assert!(gate.evaluate(&dark).should_process);
        let decision = gate.evaluate(&bright);

        assert!(decision.should_process);
        assert_eq!(decision.reason, "changed");
    }

    #[test]
    fn disabled_mode_always_processes() {
        let mut gate = FrameDiffGate::new(FrameDiffConfig {
            enabled: false,
            threshold: 0.006,
            force_ocr_every_frames: 15,
        });

        let frame = solid_frame(32);
        assert!(gate.evaluate(&frame).should_process);
        assert!(gate.evaluate(&frame).should_process);
    }
}
