import hmac
import os
import tempfile
import asyncio
from functools import lru_cache

import httpx
from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.responses import JSONResponse
from faster_whisper import WhisperModel

app = FastAPI(title="VaartaX Local AI Gateway", docs_url=None, redoc_url=None)
ollama_slots = asyncio.Semaphore(1)


def authorize(authorization: str | None = Header(default=None)) -> None:
    expected = os.environ.get("AI_GATEWAY_TOKEN", "").strip()
    supplied = authorization.removeprefix("Bearer ").strip() if authorization else ""
    if not expected or not hmac.compare_digest(supplied, expected):
        raise HTTPException(status_code=401, detail="Invalid AI gateway token")


@lru_cache(maxsize=2)
def whisper(model_name: str) -> WhisperModel:
    return WhisperModel(
        model_name,
        device=os.environ.get("WHISPER_DEVICE", "cpu"),
        compute_type=os.environ.get("WHISPER_COMPUTE_TYPE", "int8"),
    )


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.on_event("startup")
async def warm_ollama() -> None:
    """Load and retain the configured model before the first live request."""
    base_url = os.environ.get("OLLAMA_INTERNAL_URL", "http://ollama:11434").rstrip("/")
    model = os.environ.get("OLLAMA_MODEL", "qwen2.5:3b").strip()
    payload = {
        "model": model,
        "stream": False,
        "keep_alive": "30m",
        "messages": [{"role": "user", "content": "Reply OK"}],
        "options": {"num_predict": 2, "num_ctx": 1024},
    }
    for delay in (2, 4, 8, 12):
        try:
            async with httpx.AsyncClient(timeout=180) as client:
                response = await client.post(f"{base_url}/api/chat", json=payload)
                if response.is_success:
                    return
        except httpx.HTTPError:
            pass
        await asyncio.sleep(delay)


@app.post("/api/chat", dependencies=[Depends(authorize)])
async def ollama_chat(payload: dict) -> JSONResponse:
    base_url = os.environ.get("OLLAMA_INTERNAL_URL", "http://ollama:11434").rstrip("/")
    try:
        payload.setdefault("keep_alive", "30m")
        async with ollama_slots:
            async with httpx.AsyncClient(timeout=240) as client:
                response = await client.post(f"{base_url}/api/chat", json=payload)
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail=f"Ollama is unavailable: {exc}") from exc
    return JSONResponse(content=response.json(), status_code=response.status_code)


@app.post("/v1/audio/transcriptions", dependencies=[Depends(authorize)])
async def transcribe(
    file: UploadFile = File(...),
    model: str = Form(default="small"),
    language: str = Form(default="auto"),
    response_format: str = Form(default="verbose_json"),
) -> dict:
    del response_format
    suffix = os.path.splitext(file.filename or "recording.webm")[1] or ".webm"
    with tempfile.NamedTemporaryFile(suffix=suffix) as temporary:
        while chunk := await file.read(1024 * 1024):
            temporary.write(chunk)
        temporary.flush()
        segments, info = whisper(model).transcribe(
            temporary.name,
            language=None if language == "auto" else language,
            vad_filter=True,
            beam_size=5,
        )
        rows = [
            {"start": item.start, "end": item.end, "text": item.text.strip()}
            for item in segments
            if item.text.strip()
        ]
    return {
        "text": " ".join(item["text"] for item in rows),
        "language": info.language,
        "duration": info.duration,
        "segments": rows,
    }
