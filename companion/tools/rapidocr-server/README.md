# RapidOCR Local Server

This is a tiny local HTTP server that wraps RapidOCR and returns structured OCR.

## Install (Python)
From this folder:
```
python -m venv .venv
.venv\\Scripts\\activate
pip install -r requirements.txt
```

## Run
```
python app.py
```

Server runs at:
```
http://127.0.0.1:8000/ocr
```

## Response Shape (what Screenpipe expects)
```
{
  "text": "...",
  "structured_data": [ { "box": [[x,y],...], "txt": "...", "score": 0.98 }, ... ],
  "confidence": 0.92
}
```
