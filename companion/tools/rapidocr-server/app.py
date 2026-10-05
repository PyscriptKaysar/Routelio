from __future__ import annotations

import os
from typing import List, Optional

from rapidocr import RapidOCR, EngineType, OCRVersion, ModelType, LangRec
from fastapi import FastAPI, HTTPException, Request
import uvicorn

app = FastAPI()


# Initialize RapidOCR with v4 models using OpenVINO backend
# OpenVINO provides GPU acceleration for Intel GPUs and CPU support for AMD/Intel
# Models will auto-download on first use
engine = RapidOCR(
    config_path="rapidocr-lowlag.yaml",
    params={
        "Det.engine_type": EngineType.OPENVINO,
        "Det.ocr_version": OCRVersion.PPOCRV4,
        "Det.model_type": ModelType.MOBILE,
        "Cls.engine_type": EngineType.OPENVINO,
        "Rec.engine_type": EngineType.OPENVINO,
        "Rec.ocr_version": OCRVersion.PPOCRV4,
        "Rec.model_type": ModelType.MOBILE,
        "Rec.lang_type": LangRec.CH,
    }
)
print("[INFO] ✅ RapidOCR initialized with PP-OCRv4 Mobile (OpenVINO)")
print("[INFO] 🔽 Models will auto-download on first inference if needed")
print("[INFO] 🎮 OpenVINO: Intel GPU acceleration / AMD & Intel CPU support")


@app.post("/ocr/raw")
async def ocr_raw(request: Request):
    """OCR endpoint that accepts raw binary image data (no base64 encoding)"""
    try:
        # Read raw binary body directly
        image_bytes = await request.body()
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Failed to read request body: {exc}") from exc

    import time
    start_time = time.time()
    result = engine(image_bytes)  # Returns RapidOCROutput object
    elapse = time.time() - start_time

    # Check if result is None or empty
    if result is None or not result:
        return {"text": "", "structured_data": [], "confidence": 0.0, "elapse": elapse}

    # New API: result has boxes, txts, scores attributes
    structured = []
    if result.boxes is not None and result.txts is not None and result.scores is not None:
        for box, txt, score in zip(result.boxes, result.txts, result.scores):
            structured.append({
                "box": box.tolist() if hasattr(box, 'tolist') else box,
                "txt": txt,
                "score": float(score)
            })
    
    if not structured:
        return {"text": "", "structured_data": [], "confidence": 0.0, "elapse": elapse}
    
    text_parts = [item["txt"] for item in structured if item["txt"]]
    text = "\n".join(text_parts)

    scores = [item["score"] for item in structured]
    confidence = sum(scores) / len(scores) if scores else 0.0

    return {
        "text": text,
        "structured_data": structured,
        "confidence": confidence,
        "elapse": elapse,
    }


if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=8000)
