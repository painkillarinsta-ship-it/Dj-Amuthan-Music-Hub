from __future__ import annotations

import asyncio
import io
import json
import math
import os
import shutil
import subprocess
import sys
import tempfile
import time
import uuid
from pathlib import Path
from typing import Any
from urllib.parse import quote
from urllib.error import URLError
from urllib.request import Request, urlopen

import numpy as np
import soundfile as sf
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from scipy import ndimage, signal
from starlette.background import BackgroundTask

ROOT = Path(__file__).resolve().parent.parent
MAX_UPLOAD_BYTES = 100 * 1024 * 1024
MAX_AUDIO_SECONDS = 20 * 60
TEMP_JOBS: dict[str, dict[str, Any]] = {}

app = FastAPI(title="DJ AMUTHAN Local Audio Service", version="1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["null"],
    allow_origin_regex=r"https?://(localhost|127\.0\.0\.1)(:\d+)?",
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type"],
    expose_headers=["X-Amuthan-Report"],
)


def _read_config() -> dict[str, Any]:
    path = ROOT / "ai_config.json"
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}


def _demucs_installed() -> bool:
    try:
        from demucs.separate import main as _demucs_main  # noqa: F401
        return True
    except ImportError:
        return False


def _ollama_status() -> dict[str, Any]:
    config = _read_config().get("local_chat", {})
    model = str(config.get("model", "")).strip()
    if not model:
        return {"available": False, "model": "", "message": "Configure a local Ollama model in ai_config.json."}
    request = Request(f"{config.get('base_url', 'http://127.0.0.1:11434')}/api/tags")
    try:
        with urlopen(request, timeout=1.5) as response:
            data = json.loads(response.read().decode("utf-8"))
        installed = [item.get("name", "") for item in data.get("models", [])]
        found = any(name == model or name.startswith(model + ":") for name in installed)
        return {"available": found, "model": model, "message": "Local model ready." if found else "Ollama is running, but the configured model is not installed."}
    except (OSError, URLError, TimeoutError, json.JSONDecodeError):
        return {"available": False, "model": model, "message": "Optional local Ollama service is not running."}


def _online_ai_status() -> dict[str, Any]:
    config = _read_config().get("online_provider", {})
    variable = str(config.get("api_key_env", "AMUTHAN_AI_API_KEY"))
    ready = bool(
        config.get("configured")
        and str(config.get("base_url", "")).startswith("https://")
        and str(config.get("model", "")).strip()
        and os.environ.get(variable)
    )
    return {
        "configured": ready,
        "model": str(config.get("model", "")) if ready else "",
        "message": "Online provider configured; prompts are sent only when Online mode is selected." if ready else "Cloud AI is not configured. Nothing is sent online.",
    }


async def _read_upload(upload: UploadFile) -> bytes:
    contents = await upload.read(MAX_UPLOAD_BYTES + 1)
    if not contents:
        raise HTTPException(status_code=400, detail="Choose a non-empty audio file.")
    if len(contents) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Audio file exceeds the 100 MB local processing limit.")
    return contents


def _decode(contents: bytes) -> tuple[np.ndarray, int]:
    try:
        audio, sample_rate = sf.read(io.BytesIO(contents), dtype="float32", always_2d=True)
    except (RuntimeError, ValueError) as error:
        raise HTTPException(status_code=415, detail=f"Could not decode audio. Use WAV or FLAC for local backend processing. {error}") from error
    if audio.shape[0] < 64:
        raise HTTPException(status_code=400, detail="Audio file is too short to process.")
    if sample_rate < 8000 or sample_rate > 192000:
        raise HTTPException(status_code=400, detail="Audio sample rate must be between 8 kHz and 192 kHz.")
    if audio.shape[0] / sample_rate > MAX_AUDIO_SECONDS:
        raise HTTPException(status_code=413, detail="Audio exceeds the 20-minute processing limit.")
    if audio.shape[1] > 2:
        raise HTTPException(status_code=415, detail="Local processing currently supports mono or stereo audio.")
    return np.nan_to_num(audio, copy=False), int(sample_rate)


def _purge_expired_jobs() -> None:
    cutoff = time.time() - 3600
    for job_id, job in list(TEMP_JOBS.items()):
        if job["created"] < cutoff:
            shutil.rmtree(job["path"], ignore_errors=True)
            TEMP_JOBS.pop(job_id, None)


def _wav_bytes(audio: np.ndarray, sample_rate: int) -> bytes:
    peak = float(np.max(np.abs(audio))) if audio.size else 0
    if peak > 0.999:
        audio = audio * (0.999 / peak)
    output = io.BytesIO()
    sf.write(output, audio, sample_rate, format="WAV", subtype="PCM_16")
    return output.getvalue()


def _process_sound(audio: np.ndarray, sample_rate: int, mode: str) -> tuple[np.ndarray, dict[str, Any]]:
    cleaned = audio.copy()
    report: dict[str, Any] = {
        "mode": mode,
        "method": "Local heuristic DSP; this is not a trained AI restoration model.",
        "corrections": [],
    }
    peak_before = float(np.max(np.abs(cleaned))) if cleaned.size else 0
    rms_before = float(np.sqrt(np.mean(cleaned ** 2))) if cleaned.size else 0
    clipping_mask = np.abs(cleaned) >= 0.995
    report["input_peak_dbfs"] = round(20 * math.log10(max(peak_before, 1e-8)), 2)
    report["input_rms_dbfs"] = round(20 * math.log10(max(rms_before, 1e-8)), 2)
    report["clipped_sample_percent"] = round(float(np.mean(clipping_mask)) * 100, 4)

    dc = np.mean(cleaned, axis=0, keepdims=True)
    if float(np.max(np.abs(dc))) > 0.0005:
        cleaned -= dc
        report["corrections"].append("Removed measured DC offset.")

    rumble_cutoff = min(30.0, sample_rate * 0.01)
    rumble_probe = signal.sosfilt(signal.butter(2, rumble_cutoff, btype="lowpass", fs=sample_rate, output="sos"), np.mean(cleaned, axis=1))
    overall_rms = float(np.sqrt(np.mean(cleaned ** 2))) if cleaned.size else 0
    rumble_ratio = float(np.sqrt(np.mean(rumble_probe ** 2))) / max(overall_rms, 1e-8)
    report["rumble_ratio"] = round(rumble_ratio, 4)
    if rumble_ratio > 0.08:
        rumble_sos = signal.butter(2, rumble_cutoff, btype="highpass", fs=sample_rate, output="sos")
        cleaned = signal.sosfilt(rumble_sos, cleaned, axis=0)
        report["corrections"].append(f"Applied a {rumble_cutoff:.0f} Hz rumble filter (measured low-frequency ratio {rumble_ratio:.2f}).")
    else:
        report["corrections"].append("No significant sub-30 Hz rumble was measured; no rumble filter applied.")

    hum_reduced: list[int] = []
    mono = np.mean(cleaned, axis=1)
    hum_stride = max(1, int(sample_rate / 2000))
    hum_sample = mono[::hum_stride].astype(np.float64, copy=False)
    hum_rate = sample_rate / hum_stride
    mono_rms = float(np.sqrt(np.mean(hum_sample ** 2))) if hum_sample.size else 0
    block_size = max(1, int(hum_rate * 2))
    for frequency in (50, 60):
        if frequency >= hum_rate * 0.47:
            continue
        block_amplitudes = []
        for start in range(0, len(hum_sample), block_size):
            block = hum_sample[start : start + block_size]
            if len(block) < hum_rate * 0.5:
                continue
            time_axis = np.arange(len(block), dtype=np.float64) / hum_rate
            block_amplitudes.append(abs(np.mean(block * np.exp(-2j * np.pi * frequency * time_axis))) * 2)
        if block_amplitudes:
            average_amplitude = float(np.mean(block_amplitudes))
            stable_hum = float(np.std(block_amplitudes)) <= max(average_amplitude * 0.35, mono_rms * 0.005)
            if mono_rms and average_amplitude > mono_rms * 0.025 and stable_hum:
                harmonic_amplitudes = [(frequency, average_amplitude)]
                for harmonic in (2, 3):
                    harmonic_frequency = frequency * harmonic
                    if harmonic_frequency >= hum_rate * 0.47:
                        continue
                    time_axis = np.arange(len(hum_sample), dtype=np.float64) / hum_rate
                    amplitude = abs(np.mean(hum_sample * np.exp(-2j * np.pi * harmonic_frequency * time_axis))) * 2
                    if amplitude > average_amplitude * 0.12:
                        harmonic_amplitudes.append((harmonic_frequency, float(amplitude)))
                for notch_frequency, _ in harmonic_amplitudes:
                    b, a = signal.iirnotch(notch_frequency, 28, fs=sample_rate)
                    cleaned = signal.lfilter(b, a, cleaned, axis=0)
                    hum_reduced.append(notch_frequency)
    if hum_reduced:
        report["corrections"].append(f"Reduced narrow-band hum near {', '.join(map(str, hum_reduced))} Hz.")
    report["hum_frequencies_hz"] = hum_reduced

    noise_reference_length = min(len(cleaned), max(1, int(sample_rate * 0.2)))
    noise_reference_rms = float(np.sqrt(np.mean(cleaned[:noise_reference_length] ** 2))) if cleaned.size else 0
    use_denoise = mode == "clean" or (overall_rms > 1e-8 and noise_reference_rms < overall_rms * 0.35)
    if len(cleaned) > 256 and use_denoise:
        nperseg = min(1024, len(cleaned))
        noverlap = nperseg * 3 // 4
        noise_frames = max(1, int(0.35 * sample_rate / (nperseg - noverlap)))
        for channel in range(cleaned.shape[1]):
            values = cleaned[:, channel]
            _, _, initial_spectrum = signal.stft(values[: min(len(values), sample_rate)], fs=sample_rate, nperseg=nperseg, noverlap=noverlap)
            initial_magnitude = np.abs(initial_spectrum)
            noise_profile = np.percentile(initial_magnitude[:, :noise_frames], 20, axis=1, keepdims=True)
            chunk_size = max(sample_rate * 15, nperseg * 8)
            overlap = min(max(sample_rate // 20, nperseg), max(nperseg, chunk_size // 4))
            output = np.empty_like(values)
            start = 0
            previous_end = 0
            while start < len(values):
                end = min(len(values), start + chunk_size)
                _, _, spectrum = signal.stft(values[start:end], fs=sample_rate, nperseg=nperseg, noverlap=noverlap)
                magnitude = np.abs(spectrum)
                reduced_magnitude = np.maximum(magnitude - 0.8 * noise_profile, magnitude * 0.28)
                _, denoised = signal.istft(reduced_magnitude * np.exp(1j * np.angle(spectrum)), fs=sample_rate, nperseg=nperseg, noverlap=noverlap)
                denoised = denoised[: end - start]
                if len(denoised) < end - start:
                    denoised = np.pad(denoised, (0, end - start - len(denoised)))
                if start == 0:
                    output[:end] = denoised
                else:
                    blend_end = min(previous_end, end)
                    blend_count = max(0, blend_end - start)
                    if blend_count:
                        fade = np.linspace(0, 1, blend_count, endpoint=False, dtype=np.float32)
                        output[start:blend_end] = output[start:blend_end] * (1 - fade) + denoised[:blend_count] * fade
                    output[blend_end:end] = denoised[blend_count:]
                previous_end = end
                if end == len(values):
                    break
                start = end - min(overlap, end // 2)
            cleaned[:, channel] = output
        report["corrections"].append("Applied conservative spectral noise reduction using a short initial-section noise estimate.")
    else:
        report["corrections"].append("No separate quiet noise reference was evident; skipped spectral reduction to preserve music.")

    clicks_reduced = 0
    for channel in range(cleaned.shape[1]):
        values = cleaned[:, channel]
        local = ndimage.median_filter(values, size=5, mode="reflect")
        impulses = np.abs(values - local) > max(0.18, float(np.std(values)) * 9)
        clicks_reduced += int(np.count_nonzero(impulses))
        values[impulses] = local[impulses]
    if clicks_reduced:
        report["corrections"].append(f"Suppressed {clicks_reduced} isolated click-like samples.")
    else:
        report["corrections"].append("No isolated click-like spikes detected.")
    report["click_like_samples_reduced"] = clicks_reduced

    repaired_samples = 0
    for channel in range(cleaned.shape[1]):
        values = cleaned[:, channel]
        clipped = np.abs(values) >= 0.985
        changes = np.diff(np.pad(clipped.astype(np.int8), (1, 1)))
        starts = np.flatnonzero(changes == 1)
        ends = np.flatnonzero(changes == -1) - 1
        for start, end in zip(starts, ends):
            count = int(end - start + 1)
            if count <= max(4, int(sample_rate * 0.0005)) and start > 0 and end + 1 < len(values):
                values[start : end + 1] = np.linspace(values[start - 1], values[end + 1], end - start + 3)[1:-1]
                repaired_samples += count
    if repaired_samples:
        report["corrections"].append(f"Interpolated {repaired_samples} short clipped peaks; severe distortion cannot be reconstructed.")
    elif report["clipped_sample_percent"] > 0:
        report["corrections"].append("Detected sustained clipping; severe distortion cannot be reconstructed by this filter.")
    report["short_clipped_samples_repaired"] = repaired_samples

    if mode == "clean":
        high_cutoff = min(16500.0, sample_rate * 0.45)
        if high_cutoff > 1000:
            mono = np.mean(cleaned, axis=1)
            analysis_rate = min(24000, high_cutoff * 2)
            smooth_stride = max(1, int(sample_rate / analysis_rate))
            analysis_audio = mono[: sample_rate * 10 : smooth_stride]
            frequencies, spectrum = signal.periodogram(analysis_audio, fs=sample_rate / smooth_stride)
            high_energy = float(np.sum(spectrum[frequencies >= high_cutoff * 0.75]))
            total_energy = float(np.sum(spectrum))
            blend = 0.16 if total_energy and high_energy / total_energy > 0.35 else 0.06
            smooth_sos = signal.butter(2, high_cutoff, btype="lowpass", fs=sample_rate, output="sos")
            smoothed = signal.sosfilt(smooth_sos, cleaned, axis=0)
            cleaned = cleaned * (1 - blend) + smoothed * blend
            report["corrections"].append(f"Applied gentle high-frequency smoothing ({int(blend * 100)}% blend).")
        presence_sos = signal.butter(2, [140, min(7500, sample_rate * 0.44)], btype="bandpass", fs=sample_rate, output="sos")
        presence = signal.sosfilt(presence_sos, cleaned, axis=0)
        cleaned = cleaned * 0.9 + presence * 0.1
        report["corrections"].append("Added a subtle clarity blend without claiming vocal isolation.")
    else:
        report["corrections"].append("Auto Repair used only measured DC, rumble, noise, click and clipping corrections.")

    threshold = 10 ** (-6 / 20)
    magnitude = np.abs(cleaned)
    compressed = np.where(magnitude > threshold, threshold + (magnitude - threshold) / 2.5, magnitude)
    cleaned = np.sign(cleaned) * compressed
    rms_after = float(np.sqrt(np.mean(cleaned ** 2))) if cleaned.size else 0
    peak_after = float(np.max(np.abs(cleaned))) if cleaned.size else 0
    target_peak = 10 ** (-1 / 20)
    gain = min(10 ** (6 / 20), target_peak / max(peak_after, 1e-8))
    if rms_after > 1e-8:
        cleaned *= gain
    peak_after = float(np.max(np.abs(cleaned))) if cleaned.size else 0
    if peak_after > target_peak:
        cleaned *= target_peak / peak_after
    report["output_peak_dbfs"] = round(20 * math.log10(max(float(np.max(np.abs(cleaned))), 1e-8)), 2)
    report["output_rms_dbfs"] = round(20 * math.log10(max(float(np.sqrt(np.mean(cleaned ** 2))), 1e-8)), 2)
    report["gain_db"] = round(20 * math.log10(max(gain, 1e-8)), 2)
    report["corrections"].append("Applied restrained compression and peak-safe loudness; final peak is capped at -1 dBFS.")
    return np.nan_to_num(cleaned), report


@app.get("/")
def home() -> FileResponse:
    return FileResponse(ROOT / "index.html")


@app.get("/style.css")
def style() -> FileResponse:
    return FileResponse(ROOT / "style.css", media_type="text/css")


@app.get("/app.js")
def script() -> FileResponse:
    return FileResponse(ROOT / "app.js", media_type="text/javascript")


@app.get("/api/status")
def status() -> dict[str, Any]:
    _purge_expired_jobs()
    demucs = _demucs_installed()
    ollama = _ollama_status()
    return {
        "offline": True,
        "restoration": True,
        "sound_cleaning": True,
        "procedural_music": True,
        "demucs_installed": demucs,
        "demucs_model": "htdemucs" if demucs else None,
        "demucs_note": "First separation may download model weights." if demucs else "Optional: install with .venv\\Scripts\\python.exe -m pip install demucs; model download is required on first use.",
        "local_chat": ollama,
        "online_ai": _online_ai_status(),
    }


@app.post("/api/analyze")
async def analyze(file: UploadFile = File(...)) -> dict[str, Any]:
    audio, sample_rate = _decode(await _read_upload(file))
    mono = np.mean(audio, axis=1)
    rms = float(np.sqrt(np.mean(mono ** 2))) if mono.size else 0
    peak = float(np.max(np.abs(mono))) if mono.size else 0
    frame = max(1, int(sample_rate * 0.01))
    padded = np.pad(mono, (0, (-len(mono)) % frame))
    envelope = np.sqrt(np.mean(padded.reshape(-1, frame) ** 2, axis=1))
    envelope -= np.mean(envelope)
    correlation = signal.correlate(envelope, envelope, mode="full", method="fft")[len(envelope) - 1 :]
    frames_per_second = sample_rate / frame
    low = max(1, int(frames_per_second * 60 / 200))
    high = min(len(correlation), int(frames_per_second * 60 / 60))
    bpm = None
    if high > low and correlation[0] > 0:
        lag = low + int(np.argmax(correlation[low:high]))
        estimate = 60 * frames_per_second / lag
        bpm = round(float(estimate), 1)
    spectrum = np.abs(np.fft.rfft(mono[: min(len(mono), sample_rate * 10)])) if mono.size else np.array([])
    frequencies = np.fft.rfftfreq(min(len(mono), sample_rate * 10), 1 / sample_rate) if mono.size else np.array([])
    centroid = float(np.sum(frequencies * spectrum) / max(np.sum(spectrum), 1e-8))
    return {
        "duration_seconds": round(len(audio) / sample_rate, 2),
        "sample_rate": sample_rate,
        "channels": audio.shape[1],
        "peak_dbfs": round(20 * math.log10(max(peak, 1e-8)), 2),
        "rms_dbfs": round(20 * math.log10(max(rms, 1e-8)), 2),
        "estimated_bpm": bpm,
        "spectral_magnitude_indicator": round(centroid, 2),
        "note": "BPM is a rough onset-envelope estimate; source quality analysis is descriptive, not an AI judgment.",
    }


@app.post("/api/restore")
async def restore(
    file: UploadFile = File(...),
    denoise: bool = Form(True),
    reduce_clicks: bool = Form(True),
    voice_clarity: bool = Form(True),
    normalize: bool = Form(True),
) -> FileResponse:
    audio, sample_rate = _decode(await _read_upload(file))
    restored = audio.copy()
    if denoise:
        for channel in range(restored.shape[1]):
            nperseg = min(1024, max(64, len(restored)))
            noverlap = nperseg * 3 // 4
            _, _, spectrum = signal.stft(restored[:, channel], fs=sample_rate, nperseg=nperseg, noverlap=noverlap)
            magnitude = np.abs(spectrum)
            noise_profile = np.percentile(magnitude[:, : max(1, int(0.35 * sample_rate / (nperseg - noverlap)))], 65, axis=1, keepdims=True)
            clean_magnitude = np.maximum(magnitude - 1.15 * noise_profile, magnitude * 0.12)
            _, cleaned = signal.istft(clean_magnitude * np.exp(1j * np.angle(spectrum)), fs=sample_rate, nperseg=nperseg, noverlap=noverlap)
            count = min(len(cleaned), len(restored))
            restored[:count, channel] = cleaned[:count]
    if reduce_clicks and len(restored) > 4:
        for channel in range(restored.shape[1]):
            values = restored[:, channel]
            local = ndimage.median_filter(values, size=5, mode="reflect")
            impulses = np.abs(values - local) > max(0.16, float(np.std(values)) * 8)
            values[impulses] = local[impulses]
    if voice_clarity:
        sos = signal.butter(2, [100, min(9000, sample_rate * 0.47)], btype="bandpass", fs=sample_rate, output="sos")
        clarity = signal.sosfilt(sos, restored, axis=0)
        restored = restored * 0.68 + clarity * 0.32
    if normalize:
        peak = float(np.max(np.abs(restored))) if restored.size else 0
        if peak > 0:
            restored *= min(10 ** (1 / 20) / peak, 3.0)
    path = Path(tempfile.gettempdir()) / f"amuthan-restored-{uuid.uuid4().hex}.wav"
    path.write_bytes(_wav_bytes(restored, sample_rate))
    return FileResponse(path, media_type="audio/wav", filename="amuthan-restored.wav", background=BackgroundTask(path.unlink, missing_ok=True))


@app.post("/api/sound-clean")
async def sound_clean(file: UploadFile = File(...), mode: str = Form("clean")) -> FileResponse:
    if mode not in {"clean", "repair"}:
        raise HTTPException(status_code=400, detail="Choose clean or repair processing.")
    audio, sample_rate = _decode(await _read_upload(file))
    processed, report = await asyncio.to_thread(_process_sound, audio, sample_rate, mode)
    path = Path(tempfile.gettempdir()) / f"amuthan-{mode}-{uuid.uuid4().hex}.wav"
    path.write_bytes(_wav_bytes(processed, sample_rate))
    filename = f"amuthan-{mode}.wav"
    return FileResponse(
        path,
        media_type="audio/wav",
        filename=filename,
        headers={"X-Amuthan-Report": quote(json.dumps(report, separators=(",", ":")))},
        background=BackgroundTask(path.unlink, missing_ok=True),
    )


@app.post("/api/recreate")
async def recreate(bpm: int = Form(110), style: str = Form("electronic"), bars: int = Form(16)) -> FileResponse:
    if not 60 <= bpm <= 180 or not 1 <= bars <= 32:
        raise HTTPException(status_code=400, detail="Tempo must be 60–180 BPM and arrangement length 1–32 bars.")
    if style not in {"electronic", "house", "ambient"}:
        raise HTTPException(status_code=400, detail="Choose electronic, house or ambient.")
    sample_rate = 44100
    beat = 60 / bpm
    duration = beat * 4 * bars
    count = int(sample_rate * duration)
    audio = np.zeros((count, 2), dtype=np.float32)
    rng = np.random.default_rng(8642)
    step = beat / 4
    total_steps = int(duration / step)
    bass_notes = [55.0, 65.41, 73.42, 82.41]
    for tick in range(total_steps):
        start = int(tick * step * sample_rate)
        if start >= count:
            break
        if tick % 4 == 0:
            length = min(count - start, int(sample_rate * 0.18))
            t = np.arange(length) / sample_rate
            kick = np.sin(2 * np.pi * (48 * t + 65 * (1 - np.exp(-t * 26)) / 26)) * np.exp(-t * 18)
            audio[start : start + length] += kick[:, None] * 0.45
        if tick % 8 == 4 and style != "ambient":
            length = min(count - start, int(sample_rate * 0.14))
            noise = rng.normal(0, 1, length).astype(np.float32)
            noise = signal.sosfilt(signal.butter(2, 1800, btype="highpass", fs=sample_rate, output="sos"), noise)
            audio[start : start + length] += noise[:, None] * (np.exp(-np.arange(length) / (sample_rate * 0.035))[:, None]) * 0.1
        if tick % 2 == 0 and style != "ambient":
            length = min(count - start, int(sample_rate * 0.035))
            hat = rng.normal(0, 1, length).astype(np.float32) * np.exp(-np.arange(length) / (sample_rate * 0.008)) * 0.025
            audio[start : start + length] += hat[:, None]
        if tick % 4 == 0:
            length = min(count - start, int(sample_rate * (0.34 if style == "ambient" else 0.22)))
            t = np.arange(length) / sample_rate
            note = bass_notes[(tick // 16) % len(bass_notes)]
            envelope = np.minimum(1, t * 70) * np.exp(-t * (3 if style == "ambient" else 7))
            bassline = (np.sin(2 * np.pi * note * t) + 0.25 * np.sin(4 * np.pi * note * t)) * envelope * 0.18
            audio[start : start + length] += bassline[:, None]
    peak = float(np.max(np.abs(audio)))
    if peak:
        audio *= min(0.72 / peak, 1)
    path = Path(tempfile.gettempdir()) / f"amuthan-backing-{uuid.uuid4().hex}.wav"
    path.write_bytes(_wav_bytes(audio, sample_rate))
    return FileResponse(path, media_type="audio/wav", filename=f"amuthan-original-{bpm}bpm.wav", background=BackgroundTask(path.unlink, missing_ok=True))


@app.post("/api/master")
async def master_audio(
    file: UploadFile = File(...),
    target_dbfs: float = Form(-14),
    stereo_width: float = Form(1.05),
) -> FileResponse:
    if not -20 <= target_dbfs <= -8 or not 0.8 <= stereo_width <= 1.2:
        raise HTTPException(status_code=400, detail="Master target or stereo width is outside safe limits.")
    audio, sample_rate = _decode(await _read_upload(file))
    if audio.shape[1] > 1:
        mid = (audio[:, 0] + audio[:, 1]) * 0.5
        side = (audio[:, 0] - audio[:, 1]) * 0.5 * stereo_width
        audio[:, 0] = mid + side
        audio[:, 1] = mid - side
    threshold = 10 ** (-12 / 20)
    magnitude = np.abs(audio)
    compressed = np.where(magnitude > threshold, threshold + (magnitude - threshold) / 3.0, magnitude)
    audio = np.sign(audio) * compressed
    rms = float(np.sqrt(np.mean(audio ** 2))) if audio.size else 0
    target = 10 ** (target_dbfs / 20)
    gain = min(10 ** (8 / 20), target / max(rms, 1e-8))
    audio *= gain
    peak = float(np.max(np.abs(audio))) if audio.size else 0
    if peak > 10 ** (-1 / 20):
        audio *= 10 ** (-1 / 20) / peak
    path = Path(tempfile.gettempdir()) / f"amuthan-master-{uuid.uuid4().hex}.wav"
    path.write_bytes(_wav_bytes(audio, sample_rate))
    return FileResponse(path, media_type="audio/wav", filename="amuthan-mastered.wav", background=BackgroundTask(path.unlink, missing_ok=True))


@app.post("/api/separate")
async def separate(file: UploadFile = File(...)) -> dict[str, Any]:
    _purge_expired_jobs()
    if not _demucs_installed():
        raise HTTPException(status_code=503, detail="Demucs is not installed. Run setup.bat and choose optional AI stem separation.")
    contents = await _read_upload(file)
    with tempfile.TemporaryDirectory(prefix="amuthan-demucs-") as directory:
        work = Path(directory)
        source_path = work / "input.wav"
        source_path.write_bytes(contents)
        command = [
            sys.executable, "-m", "demucs.separate",
            "-n", "htdemucs", "--device", "cpu",
            "--out", str(work / "output"), str(source_path),
        ]
        try:
            result = await asyncio.to_thread(
                subprocess.run, command, capture_output=True, text=True, timeout=1800, check=False
            )
        except subprocess.TimeoutExpired as error:
            raise HTTPException(status_code=504, detail="Local separation exceeded its 30-minute safety limit.") from error
        if result.returncode:
            detail = (result.stderr or result.stdout)[-2000:]
            raise HTTPException(status_code=500, detail=f"Demucs separation failed: {detail}")
        source_stems = next((work / "output").rglob("input"), None)
        if source_stems is None or not source_stems.is_dir():
            raise HTTPException(status_code=500, detail="Demucs completed but did not produce expected stems.")
        job_id = uuid.uuid4().hex
        job_dir = Path(tempfile.gettempdir()) / f"amuthan-stems-{job_id}"
        shutil.copytree(source_stems, job_dir)
        instrumental_parts = []
        for stem_name in ("drums", "bass", "other"):
            stem_path = job_dir / f"{stem_name}.wav"
            if stem_path.is_file():
                part, part_rate = sf.read(stem_path, dtype="float32", always_2d=True)
                instrumental_parts.append((part, part_rate))
        if instrumental_parts:
            rate = instrumental_parts[0][1]
            length = min(len(part) for part, part_rate in instrumental_parts if part_rate == rate)
            channels = min(part.shape[1] for part, part_rate in instrumental_parts if part_rate == rate)
            instrumental = sum(part[:length, :channels] for part, part_rate in instrumental_parts if part_rate == rate)
            (job_dir / "instrumental.wav").write_bytes(_wav_bytes(instrumental * (1 / max(1, len(instrumental_parts))), rate))
    TEMP_JOBS[job_id] = {"path": job_dir, "created": time.time()}
    return {"job_id": job_id, "stems": ["vocals", "drums", "bass", "other"], "model": "htdemucs", "note": "AI stems separated locally with Demucs."}


@app.get("/api/stems/{job_id}/{stem_name}")
def get_stem(job_id: str, stem_name: str) -> FileResponse:
    job = TEMP_JOBS.get(job_id)
    if not job or stem_name not in {"vocals", "drums", "bass", "other", "instrumental"}:
        raise HTTPException(status_code=404, detail="Stem result was not found or has expired.")
    path = job["path"] / f"{stem_name}.wav"
    if not path.is_file():
        raise HTTPException(status_code=404, detail="This model did not produce the requested stem.")
    return FileResponse(path, media_type="audio/wav", filename=f"{stem_name}.wav")


@app.post("/api/chat")
async def chat(payload: dict[str, str]) -> dict[str, str]:
    config = _read_config().get("local_chat", {})
    model = str(config.get("model", "")).strip()
    prompt = str(payload.get("message", "")).strip()
    if not prompt or len(prompt) > 2000:
        raise HTTPException(status_code=400, detail="Enter a message up to 2000 characters.")
    if not model:
        raise HTTPException(status_code=503, detail="Offline chat model is not configured. Local audio commands remain available without a language model.")
    request = Request(
        f"{config.get('base_url', 'http://127.0.0.1:11434')}/api/chat",
        data=json.dumps({
            "model": model,
            "stream": False,
            "messages": [
                {"role": "system", "content": "You are AMUTHAN AI, a helpful DJ audio assistant. Answer clearly in the language used by the user. Do not claim to perform audio actions; explain how the local studio controls work."},
                {"role": "user", "content": prompt},
            ],
        }).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        response = await asyncio.to_thread(urlopen, request, timeout=60)
        with response:
            data = json.loads(response.read().decode("utf-8"))
        return {"reply": data.get("message", {}).get("content", "The local model returned an empty reply."), "model": model}
    except (OSError, URLError, TimeoutError, json.JSONDecodeError) as error:
        raise HTTPException(status_code=502, detail=f"Could not contact the configured local model: {error}") from error


@app.post("/api/online-chat")
async def online_chat(payload: dict[str, str]) -> dict[str, str]:
    config = _read_config().get("online_provider", {})
    status = _online_ai_status()
    if not status["configured"]:
        raise HTTPException(status_code=503, detail="Online AI is not configured. Set an HTTPS OpenAI-compatible endpoint, model, and API-key environment variable in ai_config.json/Windows.")
    prompt = str(payload.get("message", "")).strip()
    if not prompt or len(prompt) > 2000:
        raise HTTPException(status_code=400, detail="Enter a message up to 2000 characters.")
    base_url = str(config["base_url"]).rstrip("/")
    key = os.environ[str(config.get("api_key_env", "AMUTHAN_AI_API_KEY"))]
    request = Request(
        f"{base_url}/v1/chat/completions",
        data=json.dumps({
            "model": str(config["model"]),
            "messages": [
                {"role": "system", "content": "You are AMUTHAN AI, a helpful DJ audio assistant. Answer clearly in the language used by the user. Do not claim to perform audio actions; explain how the local studio controls work."},
                {"role": "user", "content": prompt},
            ],
        }).encode("utf-8"),
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {key}"},
        method="POST",
    )
    try:
        response = await asyncio.to_thread(urlopen, request, timeout=60)
        with response:
            data = json.loads(response.read().decode("utf-8"))
        reply = data.get("choices", [{}])[0].get("message", {}).get("content", "")
        if not reply:
            raise HTTPException(status_code=502, detail="Online provider returned an empty response.")
        return {"reply": reply, "model": str(config["model"])}
    except (OSError, URLError, TimeoutError, json.JSONDecodeError) as error:
        raise HTTPException(status_code=502, detail=f"Online provider request failed: {error}") from error
