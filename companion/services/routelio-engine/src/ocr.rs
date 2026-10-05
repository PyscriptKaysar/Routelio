use reqwest::Client;
use image::DynamicImage;
use serde::{Deserialize, Serialize};
use anyhow::Result;
use std::time::Instant;

/// OCR client for RapidOCR via HTTP raw binary
#[derive(Clone)]
pub struct OcrClient {
    client: Client,
    api_url: String,
}

#[derive(Deserialize)]
pub struct OcrResponse {
    pub text: String,
    pub structured_data: Option<Vec<OcrBox>>,
    pub elapse: Option<f64>,
}

#[derive(Deserialize, Serialize)]
pub struct OcrBox {
    #[serde(rename = "txt")]
    pub text: String,
    #[serde(rename = "score")]
    pub confidence: Option<f64>,
    #[serde(rename = "box")]
    pub bbox: Option<Vec<Vec<f64>>>,
}

pub struct OcrResult {
    pub text: String,
    pub structured_json: String,
    pub server_elapse: f64,
    pub encode_seconds: f64,
    pub http_seconds: f64,
    pub parse_seconds: f64,
}

impl OcrClient {
    pub fn new(api_url: String) -> Self {
        Self {
            client: Client::new(),
            api_url,
        }
    }

    pub async fn perform_ocr(&self, image: &DynamicImage) -> Result<OcrResult> {
        // Convert to grayscale and encode as PNG
        let encode_start = Instant::now();
        let gray_image = image.to_luma8();
        let gray_dynamic = DynamicImage::ImageLuma8(gray_image);
        
        let mut buffer = Vec::new();
        let mut cursor = std::io::Cursor::new(&mut buffer);
        gray_dynamic.write_to(&mut cursor, image::ImageFormat::Png)?;
        let encode_seconds = encode_start.elapsed().as_secs_f64();

        // Send raw PNG bytes via HTTP POST
        let http_start = Instant::now();
        let response = self.client
            .post(&self.api_url)
            .header("Content-Type", "application/octet-stream")
            .body(buffer)
            .send()
            .await?;
        
        if !response.status().is_success() {
            anyhow::bail!("OCR API error: {}", response.status());
        }

        let parse_start = Instant::now();
        let ocr_response: OcrResponse = response.json().await?;
        let http_seconds = http_start.elapsed().as_secs_f64();
        let parse_seconds = parse_start.elapsed().as_secs_f64();

        // Serialize structured data
        let structured_json = if let Some(data) = ocr_response.structured_data {
            serde_json::to_string(&data)?
        } else {
            "[]".to_string()
        };

        Ok(OcrResult {
            text: ocr_response.text,
            structured_json,
            server_elapse: ocr_response.elapse.unwrap_or(0.0),
            encode_seconds,
            http_seconds,
            parse_seconds,
        })
    }
}
