import hashlib
import os
# Fix for Mac AVFFrameReceiver conflict
os.environ["OPENCV_VIDEOIO_PRIORITY_BACKEND"] = "FFMPEG"

import json
import asyncio
from contextlib import asynccontextmanager
import inspect
import threading
import anyio
from fastapi import FastAPI, Body, BackgroundTasks, HTTPException, Request, UploadFile, File, Form
from fastapi.responses import JSONResponse, StreamingResponse
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from typing import Any, Optional

from core.frontend_delivery import FrontendDelivery

from core.audio_signal_analyzer import (
    AudioSignalAnalyzer,
    FFmpegAudioWaveformReader,
)
from core.preview_stream_cache import PreviewStreamCache
from core.stream_proxy import StreamProxyService
from core.youtube_client import YouTubeClient
from core.asset_repository import AssetRepository
from core.hook_discovery_engine import HookDiscoveryEngine
from core.gemini_errors import HookDiscoveryError
from core.render_engine import RemotionRenderEngine
from core.speech_transcriber import CompositeSpeechTranscriber, FasterWhisperSpeechTranscriber
from core.tinyasr_transcriber import TinyASRSpeechTranscriber
from core.whisper_model_manager import WhisperDownloadBusyError


@asynccontextmanager
async def lifespan(_app: FastAPI):
    def _startup_prune() -> None:
        prune_fn = getattr(asset_repository, "prune_legacy_previews", None)
        if callable(prune_fn):
            prune_fn()
        valid_ids: Optional[set[str]] = None
        try:
            list_ids_fn = getattr(asset_repository, "list_cached_video_ids", None)
            if callable(list_ids_fn):
                ids = list_ids_fn()
                if isinstance(ids, (set, list, tuple)):
                    valid_ids = {str(v) for v in ids if isinstance(v, str) and v}
            else:
                listed = asset_repository.list_cached_videos()
                if isinstance(listed, list):
                    valid_ids = {
                        str(item["video_id"])
                        for item in listed
                        if isinstance(item, dict) and isinstance(item.get("video_id"), str) and item["video_id"]
                    }
        except Exception as exc:
            print(f"[lifespan] Warning: could not enumerate cached videos for stream cache prune: {exc}")
        stream_proxy.prune_cache(valid_video_ids=valid_ids)

    asyncio.create_task(asyncio.to_thread(_startup_prune))
    try:
        yield
    finally:
        cleanup_steps = (
            ("render_engine", lambda: render_engine.terminate_all() if hasattr(render_engine, "terminate_all") else None),
            ("speech_transcriber", lambda: speech_transcriber.unload_all()),
            ("face_tracker", lambda: face_tracker.close() if hasattr(face_tracker, "close") else None),
            ("facecam_detector", lambda: facecam_detector.close() if hasattr(facecam_detector, "close") else None),
        )
        for name, step in cleanup_steps:
            try:
                step()
            except Exception as exc:
                print(f"[lifespan] Warning: failed to clean up {name}: {exc}")
        try:
            await stream_proxy.aclose()
        except Exception as exc:
            print(f"[lifespan] Warning: failed to close stream_proxy: {exc}")


app = FastAPI(title="Yonru API", version="0.7.1", lifespan=lifespan)

backend_dir = os.path.dirname(os.path.abspath(__file__))
frontend_dist = os.path.abspath(os.path.join(backend_dir, "../frontend/.output/public"))
frontend_delivery = FrontendDelivery(
    lambda: frontend_dist,
    static_dir="static",
    assets_dir="temp_assets",
)
# Install selective GZip before CORS so Starlette LIFO keeps CORSMiddleware outermost.
frontend_delivery.install_middleware(app)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Mount /_nuxt, /static, and /assets and ensure required asset directories exist
frontend_delivery.mount_static_assets(app)

# Thread-safe Job Management Seam
from core.job_store import JSONFileJobStore
jobs = JSONFileJobStore("temp_assets/jobs")

from core.prompt_repository import FilePromptRepository
prompts_dir = os.path.join(backend_dir, "prompts")
prompt_repository = FilePromptRepository(prompts_dir)

from core.config_store import DotEnvConfigStore
config_store = DotEnvConfigStore(os.path.join(backend_dir, ".env"))

from core.tool_runtime_resolver import ToolRuntimeResolver
tool_runtime_resolver = ToolRuntimeResolver(config_store=config_store)

cookie_path = os.path.abspath(os.path.join(backend_dir, "cookies.txt"))
from core.system_repository import ExporterBrowserBusyError, SystemRepository
system_repository = SystemRepository(
    config_store=config_store,
    cookies_path=cookie_path,
    tool_runtime_resolver=tool_runtime_resolver,
)

from core.release_service import ReleaseService
release_service = ReleaseService(
    current_version=app.version,
    cache_path=os.path.join(backend_dir, "temp_assets", "cache", "github_releases.json"),
)

from core.self_update_service import (
    EnvSupervisorPort,
    LocalRequestError,
    PlatformArchivePort,
    PlatformGitPort,
    RenderActivityTracker,
    SelfUpdateError,
    SelfUpdateService,
    validate_local_request,
)
repo_root = os.path.abspath(os.path.join(backend_dir, ".."))
_WORKSPACE_ID = hashlib.sha256(
    os.path.normcase(os.path.realpath(repo_root)).encode("utf-8")
).hexdigest()[:16]
render_activity_tracker = RenderActivityTracker()
self_update_service = SelfUpdateService(
    current_version=app.version,
    git_port=PlatformGitPort(repo_root=repo_root),
    archive_port=PlatformArchivePort(repo_root=repo_root),
    supervisor_port=EnvSupervisorPort(),
    job_store=jobs,
    render_tracker=render_activity_tracker,
    repo_root=repo_root,
)

from core.media_transcoder import MediaTranscoder
media_transcoder = MediaTranscoder(
    config_store=config_store,
    hardware_profiler=system_repository.hardware_profiler,
    tool_runtime_resolver=tool_runtime_resolver,
)

from core.face_tracker import FaceTracker
face_tracker = FaceTracker()

from core.facecam_detector import FacecamDetector
facecam_detector = FacecamDetector()

from core.media_library import (
    DuplicateHandlingMode,
    MAX_IMAGE_FILE_BYTES,
    WorkspaceMediaLibrary,
)
media_library = WorkspaceMediaLibrary(output_dir="temp_assets")

from core.clip_session_store import ClipSessionStore
clip_session_store = ClipSessionStore(
    "temp_assets/clips",
    output_dir="temp_assets",
    config_store=config_store,
    media_transcoder=media_transcoder,
    face_tracker=face_tracker,
    media_library=media_library,
    on_before_delete=frontend_delivery.abort_active_streams,
)

youtube_client = YouTubeClient(cookie_path=cookie_path)
stream_cache = PreviewStreamCache(cache_dir="temp_assets/stream_cache")
stream_proxy = StreamProxyService(youtube_client=youtube_client, cache=stream_cache)
asset_repository = AssetRepository(
    output_dir="temp_assets",
    youtube_client=youtube_client,
    config_store=config_store,
    media_transcoder=media_transcoder,
    on_before_delete=frontend_delivery.abort_active_streams,
)
render_engine = RemotionRenderEngine(
    output_dir="static/output",
    config_store=config_store,
    face_tracker=face_tracker,
    media_transcoder=media_transcoder,
    clip_session_store=clip_session_store,
    hardware_profiler=system_repository.hardware_profiler,
    tool_runtime_resolver=tool_runtime_resolver,
    media_library=media_library,
    asset_repository=asset_repository,
)

faster_whisper_transcriber = FasterWhisperSpeechTranscriber(
    model_size="medium",
    hardware_profiler=system_repository.hardware_profiler,
    config_store=config_store,
)
tinyasr_transcriber = TinyASRSpeechTranscriber(
    tool_runtime_resolver=tool_runtime_resolver,
)
speech_transcriber = CompositeSpeechTranscriber(
    faster_whisper=faster_whisper_transcriber,
    tinyasr=tinyasr_transcriber,
    config_store=config_store,
    whisper_cache_checker=system_repository.is_whisper_model_downloaded,
)
hook_discovery_engine = HookDiscoveryEngine(
    config_store=config_store,
    prompt_repository=prompt_repository,
    media_transcoder=media_transcoder,
)

audio_signal_analyzer = AudioSignalAnalyzer(
    waveform_reader=FFmpegAudioWaveformReader(
        tool_runtime_resolver=tool_runtime_resolver
    )
)

from core.workflow_coordinator import ClipWorkflowCoordinator
workflow_coordinator = ClipWorkflowCoordinator(
    job_store=jobs,
    asset_repository=asset_repository,
    youtube_client=youtube_client,
    speech_transcriber=speech_transcriber,
    prompt_repository=prompt_repository,
    config_store=config_store,
    clip_session_store=clip_session_store,
    hook_discovery_engine=hook_discovery_engine,
    stream_proxy=stream_proxy,
    audio_signal_analyzer=audio_signal_analyzer,
    preview_stream_cache=stream_cache,
    facecam_detector=facecam_detector,
)


# --- Request Models ---

class AnalyzeRequest(BaseModel):
    url: str
    language: str = "auto"
    prompt_file: Optional[str] = "prompt.json"
    num_hooks: Optional[int] = 10
    auto_hooks: Optional[bool] = False
    extraction_mode: Optional[str] = "preset"
    preset_id: Optional[str] = None
    focus_topic: Optional[str] = None
    min_duration: Optional[int] = None
    max_duration: Optional[int] = None
    content_mode: Optional[str] = None

class HookBoundsUpdate(BaseModel):
    previous_start: float
    previous_end: float
    start: float
    end: float
    original_start: Optional[float] = None
    original_end: Optional[float] = None
    hook_id: Optional[str] = None

class ExtractRequest(BaseModel):
    job_id: str
    start_time: float
    end_time: float
    theme: Optional[str] = None
    whisper_model: Optional[str] = None
    transcription_engine: Optional[str] = None
    replace_clip_id: Optional[str] = None
    hook_bounds_update: Optional[HookBoundsUpdate] = None

class RenderRequest(BaseModel):
    job_id: str
    hook_index: int = 0
    video_layout: Optional[str] = "vertical"
    gaming_split_ratio: Optional[float] = None
    facecam_position: Optional[str] = None
    facecam_mode: Optional[str] = None
    gameplay_mode: Optional[str] = None
    gameplay_pan_x: Optional[float] = None
    facecam_vertical_y: Optional[float] = None
    gameplay_vertical_y: Optional[float] = None
    facecam_box: Optional[dict[str, Any]] = None
    landscape_background: Optional[str] = "black"
    landscape_blur_radius: Optional[int] = 25
    landscape_darkness: Optional[int] = 35
    subtitle_position: str = "bottom"
    subtitle_offset: int = 50
    auto_adaptive_subtitles: bool = True
    font: str = "Arial"
    font_size: int = 24
    face_tracking: bool = False
    crop_percent_x: float = 50.0  # 0=left, 50=center, 100=right
    split_zoom_top: Optional[float] = 1.0
    split_zoom_bottom: Optional[float] = 1.0
    split_offset_x_top: Optional[float] = 0.0
    split_offset_y_top: Optional[float] = 0.0
    split_offset_x_bottom: Optional[float] = 0.0
    split_offset_y_bottom: Optional[float] = 0.0
    subtitle_sync_offset: float = 0.0  # Timing adjustment in MS
    subtitle_mode: str = "word"
    timeline_tracks: Optional[list] = None
    # Subtitle Style
    subtitle_animation: str = "pop"
    subtitle_highlight_mode: str = "color"
    subtitle_highlight_color: str = "#CFFF50"
    subtitle_text_color: str = "#FFFFFF"
    subtitle_stroke_color: str = "#000000"
    subtitle_stroke_width: float = 4.0
    subtitle_font_weight: int = 900
    subtitle_text_transform: str = "uppercase"
    subtitle_background: str = "none"
    subtitle_background_opacity: float = 0.7
    subtitle_word_spacing: int = 0
    subtitles_enabled: bool = True
    # Render Controls
    volume: Optional[float] = None
    fps: float = 30.0
    transcript: Optional[list] = None
    output_name: Optional[str] = None
    # Cover Slide (Intro)
    cover_enabled: Optional[bool] = None
    cover_duration: Optional[float] = None
    cover_text_overlays: Optional[list] = None
    cover_x_offset: Optional[float] = None
    cover_background_dim: Optional[float] = None
    cover_background_blur: Optional[float] = None
    # Backward-compatible Thumbnail
    thumbnail_enabled: bool = False
    thumbnail_duration: float = 1.0
    thumbnail_text_overlays: Optional[list] = None
    thumbnail_x_offset: float = 50.0
    # Censorship
    audio_bleep_enabled: bool = False
    audio_bleep_source: Optional[str] = "mute"
    custom_bleep_file: Optional[dict] = None
    censored_segments: Optional[list] = None
    
class LoadReadyClipRequest(BaseModel):
    folder_name: str
    clip_id: str
    whisper_model: Optional[str] = None
    transcription_engine: Optional[str] = None
    volume: Optional[float] = None
    fps: float = 30.0
    transcript: Optional[list] = None
    # Cover Slide (Intro)
    cover_enabled: Optional[bool] = None
    cover_duration: Optional[float] = None
    cover_text_overlays: Optional[list] = None
    cover_x_offset: Optional[float] = None
    # Backward-compatible Thumbnail
    thumbnail_enabled: bool = False
    thumbnail_duration: float = 1.0
    thumbnail_text_overlays: Optional[list] = None
    thumbnail_x_offset: float = 50.0

    # Output
    output_name: Optional[str] = None

class HookUpdateRequest(BaseModel):
    folder_name: str
    hooks: list

class DefaultStyleSettingsRequest(BaseModel):
    settings: dict

class DefaultCoverStyleRequest(BaseModel):
    style: dict

DefaultThumbnailStyleRequest = DefaultCoverStyleRequest

class SystemSettingsRequest(BaseModel):
    GEMINI_API_KEY: Optional[str] = None
    GEMINI_MODEL: Optional[str] = None
    GEMINI_THINKING_LEVEL: Optional[str] = None
    TRANSCRIPTION_ENGINE: Optional[str] = None
    WHISPER_MODEL: Optional[str] = None
    FFMPEG_PATH: Optional[str] = None
    NODE_PATH: Optional[str] = None

class ValidateKeyRequest(BaseModel):
    api_key: str
    model_name: Optional[str] = None

class ValidateBinaryPathRequest(BaseModel):
    tool: str
    path: str

class UploadCookiesRequest(BaseModel):
    cookies_text: str

class AddPromptRequest(BaseModel):
    promptName: str
    description: Optional[str] = ""
    prompt: str
    numHooks: Optional[int] = 10
    autoHooks: Optional[bool] = False
    folderId: str

class EditPromptRequest(BaseModel):
    id: str
    promptName: str
    description: Optional[str] = ""
    prompt: str
    numHooks: Optional[int] = 10
    autoHooks: Optional[bool] = False
    folderId: Optional[str] = None

class MovePromptRequest(BaseModel):
    folderId: str

class CreatePromptFolderRequest(BaseModel):
    name: str

class RenamePromptFolderRequest(BaseModel):
    name: str

class DeletePromptFolderRequest(BaseModel):
    moveToFolderId: Optional[str] = None
    deletePrompts: bool = False

class CoverScreenshotRequest(BaseModel):
    job_id: str
    timestamp: Optional[float] = None  # None = random

ThumbnailScreenshotRequest = CoverScreenshotRequest

class BatchDeleteClipsRequest(BaseModel):
    clips: list[dict] # list of {folder_name, clip_id}

class OpenFolderRequest(BaseModel):
    output_url: Optional[str] = None
    filename: Optional[str] = None


# --- Helpers ---


# --- Endpoints ---

@app.get("/api")
def index():
    return {
        "status": "ok",
        "service": "Yonru API v2",
        "version": app.version,
        "workspace_id": _WORKSPACE_ID,
        "mode": "dev" if os.environ.get("YONRU_SUPERVISOR_DEV") == "1" else "production",
        "target": os.environ.get("YONRU_SUPERVISOR_TARGET", "all"),
    }

@app.get("/api/releases")
async def list_releases(force: bool = False):
    """Return canonical installed version and cached stable GitHub releases."""
    return await release_service.get_releases(force=force)

class SelfUpdateTriggerRequest(BaseModel):
    targetVersion: str


@app.get("/api/self-update/preflight")
def self_update_preflight(target_version: str):
    """Run read-only safety checks before triggering a supervised self-update."""
    try:
        return self_update_service.preflight(target_version)
    except SelfUpdateError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail)


def _enforce_local_request(request: Request, *, action_label: str = "Self-update") -> None:
    client_host = request.client.host if request.client else None
    validate_local_request(
        client_host=client_host,
        origin=request.headers.get("origin"),
        referer=request.headers.get("referer"),
        action_label=action_label,
    )


@app.post("/api/self-update", status_code=202)
def trigger_self_update(req: SelfUpdateTriggerRequest, request: Request):
    """Validate loopback trust and pre-flight checks, then signal run.py supervisor to update."""
    try:
        _enforce_local_request(request, action_label="Self-update")
        return self_update_service.trigger_update(req.targetVersion)
    except SelfUpdateError as exc:
        payload: dict = {"detail": exc.detail}
        if exc.preflight is not None:
            payload["preflight"] = exc.preflight
        return JSONResponse(status_code=exc.status_code, content=payload)


@app.get("/api/self-update/status")
def self_update_status():
    """Return current self-update progress or post-restart completion/rollback state."""
    return self_update_service.get_status()


@app.post("/api/self-update/acknowledge")
def acknowledge_self_update(request: Request):
    """Clear self-update IPC status after the client finishes handling completion or error."""
    try:
        _enforce_local_request(request, action_label="Self-update")
        return self_update_service.acknowledge()
    except SelfUpdateError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail)

@app.get("/api/prompts")
def list_prompts():
    """Return canonical read-only presets, custom folders, and custom prompt templates."""
    return prompt_repository.list_catalog()

@app.post("/api/prompts/add")
def add_prompt(req: AddPromptRequest):
    """Add a new custom prompt template inside a custom folder."""
    try:
        created = prompt_repository.add_prompt(
            name=req.promptName,
            description=req.description or "",
            prompt=req.prompt,
            num_hooks=req.numHooks or 10,
            auto_hooks=req.autoHooks or False,
            folder_id=req.folderId,
        )
        return {"status": "ok", "id": created.id, "prompt": created.to_dict()}
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.put("/api/prompts/edit")
def edit_prompt(req: EditPromptRequest):
    """Edit an existing custom prompt template."""
    try:
        updated = prompt_repository.edit_prompt(
            id=req.id,
            name=req.promptName,
            description=req.description or "",
            prompt=req.prompt,
            num_hooks=req.numHooks or 10,
            auto_hooks=req.autoHooks or False,
            folder_id=req.folderId,
        )
        return {"status": "ok", "prompt": updated.to_dict()}
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except (KeyError, FileNotFoundError, IndexError) as e:
        raise HTTPException(status_code=404, detail=str(e))


@app.patch("/api/prompts/{id}/move")
def move_prompt(id: str, req: MovePromptRequest):
    """Move an existing custom prompt template to another custom folder."""
    try:
        moved = prompt_repository.move_prompt(id=id, folder_id=req.folderId)
        return {"status": "ok", "prompt": moved.to_dict()}
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except KeyError as e:
        raise HTTPException(status_code=404, detail=str(e))


@app.delete("/api/prompts/{id}")
def delete_prompt(id: str):
    """Delete an existing custom prompt template by its unique ID."""
    try:
        prompt_repository.delete_prompt(id)
        return {"status": "ok"}
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e))
    except (ValueError, FileNotFoundError, IndexError, KeyError) as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/prompt-folders")
def create_prompt_folder(req: CreatePromptFolderRequest):
    """Create a new custom prompt folder."""
    try:
        folder = prompt_repository.create_folder(req.name)
        return {"status": "ok", "folder": folder.to_dict()}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.put("/api/prompt-folders/{folder_id}")
def rename_prompt_folder(folder_id: str, req: RenamePromptFolderRequest):
    """Rename an existing custom prompt folder."""
    try:
        folder = prompt_repository.rename_folder(folder_id, req.name)
        return {"status": "ok", "folder": folder.to_dict()}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except KeyError as e:
        raise HTTPException(status_code=404, detail=str(e))


@app.delete("/api/prompt-folders/{folder_id}")
def delete_prompt_folder(
    folder_id: str, req: Optional[DeletePromptFolderRequest] = None
):
    """Delete a custom prompt folder, moving or deleting contained prompts when non-empty."""
    try:
        result = prompt_repository.delete_folder(
            folder_id,
            move_to_folder_id=req.moveToFolderId if req else None,
            delete_prompts=bool(req.deletePrompts) if req else False,
        )
        return {"status": "ok", **result}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except KeyError as e:
        raise HTTPException(status_code=404, detail=str(e))


def _hook_discovery_error_response(exc: HookDiscoveryError) -> JSONResponse:
    return JSONResponse(
        status_code=400,
        content={
            "detail": str(exc),
            "error": str(exc),
            "error_detail": exc.detail.to_dict(),
        },
    )


@app.post("/api/analyze-url")
def analyze_url(req: AnalyzeRequest, background_tasks: BackgroundTasks, force: bool = False):
    """Phase 1: Return instant ready hooks on cache hit (force=False), otherwise queue background analysis."""
    try:
        return workflow_coordinator.start_url_analysis(
            url=req.url,
            language=req.language,
            background_tasks=background_tasks,
            force=force,
            prompt_file=req.prompt_file or "prompt.json",
            num_hooks=req.num_hooks or 10,
            auto_hooks=req.auto_hooks or False,
            extraction_mode=req.extraction_mode or "preset",
            preset_id=req.preset_id,
            focus_topic=req.focus_topic,
            min_duration=req.min_duration,
            max_duration=req.max_duration,
            content_mode=req.content_mode,
        )
    except HookDiscoveryError as e:
        return _hook_discovery_error_response(e)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

@app.post("/api/extract-clip")
def extract_clip(req: ExtractRequest, background_tasks: BackgroundTasks):
    """Phase 2: Cut segment from cached full video (no re-download)"""
    if jobs.get_job(req.job_id) is None:
        raise HTTPException(status_code=404, detail="Job not found")

    try:
        return workflow_coordinator.provision_clip(
            job_id=req.job_id,
            start_time=req.start_time,
            end_time=req.end_time,
            theme=req.theme,
            whisper_model=req.whisper_model or system_repository.get_whisper_model(),
            transcription_engine=(
                req.transcription_engine or system_repository.get_transcription_engine()
            ),
            background_tasks=background_tasks,
            replace_clip_id=req.replace_clip_id,
            hook_bounds_update=req.hook_bounds_update.model_dump() if req.hook_bounds_update else None,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.get("/api/job/{job_id}")
def get_job(job_id: str):
    """Poll job status"""
    try:
        return workflow_coordinator.get_job_summary(job_id)
    except KeyError:
        print(f"[api] Job {job_id} not found — frontend will self-heal if clip context exists")
        raise HTTPException(status_code=404, detail="Job not found")

@app.post("/api/generate-hooks")
def generate_hooks():
    return {"status": "deprecated, now handled internally during analyze-url"}

@app.post("/api/render")
def render_clip(req: RenderRequest):
    """Render final 9:16 clip from cut segment with manual or AI crop"""
    job = jobs.get_job(req.job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Job not found")
    
    with render_activity_tracker.track():
        result = render_engine.render(job, req, output_name=req.output_name)
    if result:
        return {"status": "done", "output_url": result["output_url"]}
    else:
        raise HTTPException(status_code=500, detail="Render failed")

def _open_render_stream(job: dict, req: RenderRequest, cancel_event: threading.Event):
    sig = inspect.signature(render_engine.render_stream)
    kwargs: dict[str, Any] = {"output_name": req.output_name}
    if "cancel_event" in sig.parameters or any(
        p.kind == inspect.Parameter.VAR_KEYWORD for p in sig.parameters.values()
    ):
        kwargs["cancel_event"] = cancel_event
    return render_engine.render_stream(job, req, **kwargs)


@app.post("/api/render-stream")
async def render_clip_stream(req: RenderRequest, request: Request):
    """Render clip with real-time progress streaming via disconnect-aware SSE."""
    job = await asyncio.to_thread(jobs.get_job, req.job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Job not found")

    async def sse_generator():
        cancel_event = threading.Event()
        event_queue: asyncio.Queue[tuple[str, Any]] = asyncio.Queue()
        loop = asyncio.get_running_loop()
        worker_started = False

        def _render_worker() -> None:
            gen = None
            try:
                gen = _open_render_stream(job, req, cancel_event)
                for progress in gen:
                    if cancel_event.is_set():
                        break
                    try:
                        loop.call_soon_threadsafe(event_queue.put_nowait, ("event", progress))
                    except RuntimeError:
                        break
            except BaseException as exc:
                if not cancel_event.is_set() and isinstance(exc, Exception):
                    try:
                        loop.call_soon_threadsafe(
                            event_queue.put_nowait,
                            ("event", {"stage": "error", "message": str(exc)}),
                        )
                    except RuntimeError:
                        pass
            finally:
                if gen is not None:
                    try:
                        gen.close()
                    except Exception:
                        pass
                render_activity_tracker.decrement()
                try:
                    loop.call_soon_threadsafe(event_queue.put_nowait, ("done", None))
                except RuntimeError:
                    pass

        render_activity_tracker.increment()
        worker = threading.Thread(
            target=_render_worker,
            daemon=True,
            name=f"render-stream-{req.job_id}",
        )
        try:
            worker.start()
            worker_started = True
            while True:
                if await request.is_disconnected():
                    cancel_event.set()
                    break
                try:
                    kind, payload = await asyncio.wait_for(event_queue.get(), timeout=0.05)
                except asyncio.TimeoutError:
                    continue
                if kind == "done":
                    break
                yield f"data: {json.dumps(payload)}\n\n"
        finally:
            cancel_event.set()
            if worker_started:
                with anyio.CancelScope(shield=True):
                    await asyncio.to_thread(worker.join)
            else:
                render_activity_tracker.decrement()

    return StreamingResponse(
        sse_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


# --- Cache Management ---

@app.get("/api/cached")
def list_cached(
    page: int = 1,
    limit: int = 6,
    search: Optional[str] = None,
    sort_by: str = "date",
    order: str = "desc"
):
    """List, search, sort and paginate cached full videos in temp_assets."""
    return asset_repository.list_cached_videos(
        page=page,
        limit=limit,
        search=search,
        sort_by=sort_by,
        order=order
    )

@app.get("/api/ready-clips")
def list_ready_clips():
    """List all segments that have been cut and transcribed."""
    try:
        active_clip_ids = jobs.list_active_clip_ids()
    except Exception as e:
        print(f"[api] Error reading active jobs for ready-clips: {e}")
        active_clip_ids = set()
        
    filtered_clips = clip_session_store.list_ready_clips(active_clip_ids=active_clip_ids)
    return {"clips": filtered_clips}

@app.delete("/api/ready-clips/{folder_name}/{clip_id}")
def delete_ready_clip(folder_name: str, clip_id: str):
    """Delete a specific clip folder."""
    try:
        success = clip_session_store.delete_clip_with_job(folder_name, clip_id, job_store=jobs)
        if not success:
            raise HTTPException(status_code=404, detail="Clip not found")
        return {"status": "deleted", "clip_id": clip_id}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except PermissionError:
        raise HTTPException(
            status_code=409,
            detail="Cannot delete clip because a file is currently in use by another process. Close any active preview or player and try again.",
        )

@app.post("/api/ready-clips/delete-batch")
def delete_ready_clips_batch(req: BatchDeleteClipsRequest):
    """Delete multiple clips in one go."""
    return {"status": "ok", "results": clip_session_store.delete_batch(req.clips, job_store=jobs)}

@app.delete("/api/cached/{folder_name}")
def delete_cached(folder_name: str):
    """Delete titled folders in sources and clips with graceful job cancellation and strict security checks."""
    try:
        res = workflow_coordinator.delete_source_video(folder_name)
        if res.get("deleted", 0) == 0:
            raise HTTPException(status_code=404, detail="Folder not found or already deleted")
        return res
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except PermissionError:
        raise HTTPException(
            status_code=409,
            detail="Cannot delete source video because a file is currently in use by another process. Close any active preview or player and try again.",
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


class AnalyzeCachedRequest(BaseModel):
    prompt_file: Optional[str] = "prompt.json"
    num_hooks: Optional[int] = 10
    auto_hooks: Optional[bool] = False
    extraction_mode: Optional[str] = "preset"
    preset_id: Optional[str] = None
    focus_topic: Optional[str] = None
    min_duration: Optional[int] = None
    max_duration: Optional[int] = None
    content_mode: Optional[str] = None

@app.post("/api/analyze-cached/{video_id}")
def analyze_cached(video_id: str, background_tasks: BackgroundTasks, force: bool = False, req: AnalyzeCachedRequest = AnalyzeCachedRequest()):
    """Re-analyze a cached video using the new folder lookup. Supports forcing a re-analysis bypassing hooks.json."""
    try:
        return workflow_coordinator.replay_cached_analysis(
            video_id=video_id,
            background_tasks=background_tasks,
            force=force,
            prompt_file=req.prompt_file or "prompt.json",
            num_hooks=req.num_hooks or 10,
            auto_hooks=req.auto_hooks or False,
            extraction_mode=req.extraction_mode or "preset",
            preset_id=req.preset_id,
            focus_topic=req.focus_topic,
            min_duration=req.min_duration,
            max_duration=req.max_duration,
            content_mode=req.content_mode,
        )
    except HookDiscoveryError as e:
        return _hook_discovery_error_response(e)
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

class SaveHookRequest(BaseModel):
    folder_name: str
    hook: dict

@app.get("/api/cached/{folder_name}/saved_hooks")
def get_saved_hooks(folder_name: str):
    hooks = asset_repository.get_saved_hooks(folder_name)
    return {"saved_hooks": hooks}

@app.post("/api/cached/saved_hooks")
def add_saved_hook(req: SaveHookRequest):
    hooks = asset_repository.add_saved_hook(req.folder_name, req.hook)
    return {"saved_hooks": hooks}

@app.delete("/api/cached/{folder_name}/saved_hooks/{hook_id}")
def remove_saved_hook(folder_name: str, hook_id: str):
    hooks = asset_repository.delete_saved_hook(folder_name, hook_id)
    return {"saved_hooks": hooks}


@app.get("/api/cached/{folder_name}/facecam-box")
def get_source_facecam_box(folder_name: str):
    """Retrieve the persisted normalized facecam_box for a cached source video."""
    try:
        facecam_box = asset_repository.get_source_facecam_box(folder_name)
        return {
            "status": "ok",
            "folder_name": folder_name,
            "facecam_box": facecam_box,
        }
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


class RedetectFacecamRequest(BaseModel):
    clip_id: Optional[str] = None


@app.put("/api/cached/{folder_name}/facecam-box")
def update_source_facecam_box(folder_name: str, payload: dict):
    """Validate and persist (or clear with null) facecam_box on a cached source video."""
    if not isinstance(payload, dict) or "facecam_box" not in payload:
        raise HTTPException(status_code=400, detail="Payload must include 'facecam_box'.")
    try:
        saved = asset_repository.set_source_facecam_box(folder_name, payload["facecam_box"])
        jobs.sync_source_facecam_box(folder_name, saved)
        return {
            "status": "ok",
            "folder_name": folder_name,
            "facecam_box": saved,
        }
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/cached/{folder_name}/facecam-box/redetect")
def redetect_source_facecam_box(
    folder_name: str,
    req: Optional[RedetectFacecamRequest] = Body(default=None),
):
    """Re-run FacecamDetector for a cached source video and persist the normalized region."""
    try:
        return workflow_coordinator.redetect_source_facecam(
            folder_name,
            clip_id=req.clip_id if req is not None else None,
        )
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

# --- Unified Clip Session Endpoints ---

@app.get("/api/clip-session/{folder_name}/{clip_id}")
def get_clip_session(folder_name: str, clip_id: str):
    """Retrieve complete aggregate clip session (transcript, styles, timeline, history, cover, crop map)."""
    try:
        session = clip_session_store.get_clip_session(folder_name, clip_id)
        return {
            "status": "ok",
            "session": session,
        }
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.put("/api/clip-session/{folder_name}/{clip_id}")
def update_clip_session(folder_name: str, clip_id: str, payload: dict):
    """Atomically update partial or complete clip session manifests."""
    try:
        ack = clip_session_store.save_clip_session(folder_name, clip_id, payload)
        return {
            "status": "ok",
            **ack,
        }
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.put("/api/hooks")
def update_hooks(req: HookUpdateRequest):
    """Update themes/names in the source hooks.json"""
    try:
        updated = asset_repository.update_source_hooks(req.folder_name, req.hooks)
        if not updated:
            raise HTTPException(status_code=404, detail="hooks.json not found")
        jobs.sync_source_hooks(req.folder_name, req.hooks)
        return {"status": "ok"}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.put("/api/default-style-settings")
def update_default_style_settings(req: DefaultStyleSettingsRequest):
    """Persist default style settings for all future clips."""
    try:
        clip_session_store.save_default_style_settings(req.settings)
        print(f"[edit] Updated default style settings")
        return {"status": "ok"}
    except Exception as e:
        print(f"[edit] Default style save failed: {e}")
        raise HTTPException(status_code=500, detail=str(e))

@app.get("/api/default-cover-style")
def get_default_cover_style():
    """Retrieve default cover style settings."""
    style = clip_session_store.get_default_cover_style()
    return {"style": style}

@app.put("/api/default-cover-style")
def update_default_cover_style(req: DefaultCoverStyleRequest):
    """Persist default cover style settings for all future clips."""
    try:
        clip_session_store.save_default_cover_style(req.style)
        print(f"[edit] Updated default cover style")
        return {"status": "ok"}
    except Exception as e:
        print(f"[edit] Default cover style save failed: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/api/system-settings")
def get_system_settings():
    """Retrieve system settings from system repository."""
    return {"settings": system_repository.get_settings()}

@app.put("/api/system-settings")
def update_system_settings(req: SystemSettingsRequest):
    """Update system settings in system repository."""
    try:
        system_repository.update_settings(
            gemini_api_key=req.GEMINI_API_KEY,
            gemini_model=req.GEMINI_MODEL,
            gemini_thinking_level=req.GEMINI_THINKING_LEVEL,
            transcription_engine=req.TRANSCRIPTION_ENGINE,
            whisper_model=req.WHISPER_MODEL,
            ffmpeg_path=req.FFMPEG_PATH,
            node_path=req.NODE_PATH,
        )
        if (
            req.TRANSCRIPTION_ENGINE is not None
            and system_repository.get_transcription_engine() == "faster-whisper"
            and hasattr(speech_transcriber, "unload_tinyasr")
        ):
            speech_transcriber.unload_tinyasr()
        return {"status": "ok"}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to save settings: {e}")


@app.get("/api/tinyasr/cache")
def get_tinyasr_cache():
    """Inspect locally cached TinyASR runtime and language packs."""
    return system_repository.get_tinyasr_cache_status()


@app.delete("/api/tinyasr/cache")
def delete_tinyasr_cache(request: Request):
    """Unload any running TinyASR worker and clear cached TinyASR packs."""
    try:
        _enforce_local_request(request, action_label="TinyASR cache clear")
        return system_repository.clear_tinyasr_cache(
            before_clear=(
                lambda: speech_transcriber.unload_tinyasr()
                if hasattr(speech_transcriber, "unload_tinyasr")
                else None
            )
        )
    except LocalRequestError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to clear TinyASR cache: {e}")


@app.get("/api/whisper/models")
def get_whisper_models():
    """Return local cache readiness, sizes, and active download progress for optional Whisper models."""
    return system_repository.get_whisper_models_status()


@app.post("/api/whisper/models/{model_id}/download")
def download_whisper_model(model_id: str, request: Request):
    """Start a background download for an optional Whisper model (medium or large-v3)."""
    try:
        _enforce_local_request(request, action_label="Whisper model download")
        return system_repository.start_whisper_model_download(
            model_id,
            auto_activate=True,
            on_activated=(
                lambda: speech_transcriber.unload_tinyasr()
                if hasattr(speech_transcriber, "unload_tinyasr")
                else None
            ),
        )
    except LocalRequestError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail)
    except WhisperDownloadBusyError as exc:
        raise HTTPException(status_code=409, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to start Whisper model download: {exc}")


@app.get("/api/whisper/models/download-stream")
async def stream_whisper_model_download(request: Request):
    """Stream real-time Whisper model download progress via Server-Sent Events."""
    terminal_statuses = {"idle", "completed", "cancelled", "error"}

    async def _event_generator():
        last_version = -1
        while True:
            if await request.is_disconnected():
                break
            next_version, snapshot = await anyio.to_thread.run_sync(
                system_repository.wait_for_whisper_download_state_change,
                last_version,
                0.5,
            )
            if next_version != last_version:
                last_version = next_version
                payload = json.dumps(snapshot)
                yield f"data: {payload}\n\n"
                if snapshot.get("status") in terminal_statuses:
                    break
            else:
                yield ": heartbeat\n\n"

    return StreamingResponse(
        _event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.post("/api/whisper/models/download/cancel")
def cancel_whisper_model_download(request: Request):
    """Cancel the currently active Whisper model download without modifying the active engine."""
    try:
        _enforce_local_request(request, action_label="Whisper model download cancel")
        return {"status": "ok", "active_download": system_repository.cancel_whisper_model_download()}
    except LocalRequestError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail)


@app.delete("/api/whisper/models/{model_id}")
def delete_whisper_model(model_id: str, request: Request):
    """Unload and delete a locally cached Whisper model, reverting to TinyASR if it was active."""
    try:
        _enforce_local_request(request, action_label="Whisper model deletion")

        def _unload_whisper() -> None:
            if hasattr(speech_transcriber, "faster_whisper"):
                speech_transcriber.faster_whisper.unload_all()
            elif hasattr(speech_transcriber, "unload_all"):
                speech_transcriber.unload_all()

        return system_repository.delete_whisper_model(
            model_id,
            before_delete=_unload_whisper,
        )
    except LocalRequestError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail)
    except WhisperDownloadBusyError as exc:
        raise HTTPException(status_code=409, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to delete Whisper model: {exc}")


@app.post("/api/validate-gemini-key")
def validate_gemini_key(req: ValidateKeyRequest):
    """Validate if the given Gemini API keys are active and functional."""
    try:
        return system_repository.validate_gemini_keys(req.api_key, model_name=req.model_name)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/api/validate-binary-path")
def validate_binary_path(req: ValidateBinaryPathRequest):
    """Validate if a specified path contains a usable binary for the tool (ffmpeg or node)."""
    return system_repository.validate_binary_path(req.tool, req.path)



@app.get("/api/cookies-status")
def get_cookies_status():
    """Check if cookies.txt exists and return metadata."""
    return system_repository.get_cookies_status()

@app.post("/api/upload-cookies")
def upload_cookies(req: UploadCookiesRequest):
    """Validate and write cookies.txt locally."""
    try:
        system_repository.save_cookies(req.cookies_text)
        return {"status": "ok", "message": "Cookies saved successfully."}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to write cookie file: {e}")

@app.delete("/api/delete-cookies")
def delete_cookies():
    """Safely delete cookies.txt locally."""
    try:
        deleted = system_repository.delete_cookies()
        if deleted:
            return {"status": "ok", "message": "Cookies deleted successfully."}
        return {"status": "ok", "message": "No cookies file to delete."}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to delete cookie file: {e}")

@app.get("/api/system-health")
def system_health():
    """Perform a diagnostic check on system dependencies."""
    return system_repository.check_system_health()


@app.post("/api/system/ensure-exporter-browser")
def ensure_exporter_browser(request: Request):
    """Download and verify the Remotion Video Exporter Browser on demand."""
    try:
        _enforce_local_request(request, action_label="Video Exporter Browser download")
        return system_repository.ensure_exporter_browser()
    except LocalRequestError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail)
    except ExporterBrowserBusyError as exc:
        raise HTTPException(status_code=409, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except TimeoutError as exc:
        raise HTTPException(status_code=504, detail=str(exc))
    except RuntimeError as exc:
        raise HTTPException(status_code=500, detail=str(exc))

@app.get("/api/system/hardware-profile")
def hardware_profile():
    """Detect host machine hardware specs and recommend optimal Whisper transcription model."""
    return system_repository.detect_hardware_profile()

@app.post("/api/open-folder")
def open_output_folder(req: OpenFolderRequest):
    """Open host operating system file manager revealing rendered clip or output directory."""
    target = req.filename or req.output_url or ""
    res = system_repository.reveal_in_file_manager(target, base_dir=render_engine.output_dir)
    if res.get("status") == "error":
        raise HTTPException(status_code=400, detail=res.get("message", "Failed to open file manager"))
    return res


# --- Cover Slide Endpoints ---

@app.post("/api/cover/screenshot")
def cover_screenshot(req: CoverScreenshotRequest):
    """Extract a single frame from the clip video as Cover Slide frame (cover.jpg)."""
    try:
        return workflow_coordinator.extract_clip_cover(job_id=req.job_id, timestamp=req.timestamp)
    except KeyError:
        raise HTTPException(status_code=404, detail="Job not found")
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.delete("/api/cover/{folder_name}/{clip_id}")
def delete_cover(folder_name: str, clip_id: str):
    """Reset/delete cover image (cover.jpg) while strictly preserving Clip Thumbnail (thumbnail.jpg)."""
    try:
        clip_session_store.delete_cover(folder_name, clip_id)
        return {"status": "ok"}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))



@app.post("/api/load-ready-clip")
def load_ready_clip(req: LoadReadyClipRequest, background_tasks: BackgroundTasks):
    """Initialize a job state from an existing ready clip."""
    try:
        res = workflow_coordinator.load_ready_clip(
            folder_name=req.folder_name,
            clip_id=req.clip_id,
            whisper_model=req.whisper_model or system_repository.get_whisper_model(),
            transcription_engine=(
                req.transcription_engine or system_repository.get_transcription_engine()
            ),
            background_tasks=background_tasks
        )
        return {
            "job_id": res["job_id"],
            "status": res["status"],
            "clip": res["job"]["clip"],
            "hooks": res["job"]["hooks"],
            "saved_hooks": res.get("saved_hooks", []),
            "source_facecam_box": (res["job"].get("video_info") or {}).get("facecam_box"),
            "fps": res["job"]["fps"],
            "session": res["session"],
        }
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))



@app.post("/api/clips/{folder_name}/{clip_id}/track-face")
def track_face_for_clip(folder_name: str, clip_id: str):
    """Generates, saves, and returns Auto-Reframe crop_map.json for a clip."""
    try:
        points = clip_session_store.ensure_crop_map(folder_name=folder_name, clip_id=clip_id)
        return {"status": "ready", "crop_map": points}
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# --- Workspace Audio Library Endpoints ---

@app.get("/api/audio-library")
def list_audio_library():
    """Returns all audio items persisted in the workspace Audio Library."""
    items = media_library.list_items("audio")
    return {"status": "ok", "items": items}


@app.post("/api/audio-library")
async def upload_audio_library_item(
    file: UploadFile = File(...),
    duration: float = Form(0.0),
    on_duplicate: DuplicateHandlingMode = Form("prompt"),
):
    """Saves an uploaded audio file to the workspace Audio Library with duplicate handling."""
    try:
        content_bytes = await file.read()
        result = await asyncio.to_thread(
            media_library.save_item,
            "audio",
            filename=file.filename or "audio.mp3",
            content_bytes=content_bytes,
            duration=duration,
            on_duplicate=on_duplicate,
        )
        return result
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.delete("/api/audio-library/{item_id}")
def delete_audio_library_item(item_id: str):
    """Deletes an item from the Audio Library catalog and cleans up disk file if unreferenced."""
    try:
        return media_library.delete_item(
            "audio",
            item_id,
            is_referenced=clip_session_store.is_library_asset_referenced,
        )
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# --- Workspace Image Library Endpoints ---

@app.get("/api/image-library")
def list_image_library():
    """Returns all image items persisted in the workspace Image Library."""
    items = media_library.list_items("image")
    return {"status": "ok", "items": items}


@app.post("/api/image-library")
async def upload_image_library_item(
    file: UploadFile = File(...),
    on_duplicate: DuplicateHandlingMode = Form("prompt"),
):
    """Validates and saves a static image file to the workspace Image Library."""
    try:
        content_bytes = await file.read(MAX_IMAGE_FILE_BYTES + 1)
        if len(content_bytes) > MAX_IMAGE_FILE_BYTES:
            raise HTTPException(status_code=400, detail="Image file exceeds the 20 MB limit.")
        result = await asyncio.to_thread(
            media_library.save_item,
            "image",
            filename=file.filename or "image.png",
            content_bytes=content_bytes,
            on_duplicate=on_duplicate,
        )
        return result
    except HTTPException:
        raise
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.delete("/api/image-library/{item_id}")
def delete_image_library_item(item_id: str):
    """Deletes an item from the Image Library catalog and cleans up disk file if unreferenced."""
    try:
        return media_library.delete_item(
            "image",
            item_id,
            is_referenced=clip_session_store.is_library_asset_referenced,
        )
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


class StreamPrefetchRequest(BaseModel):
    start: float
    end: float


@app.get("/api/stream/{video_id}/info")
def get_stream_info(video_id: str):
    """Resolve up-to-1080p preview stream capabilities and proxied endpoints."""
    return stream_proxy.get_stream_info_sync(video_id)


@app.post("/api/stream/{video_id}/prefetch")
def start_stream_prefetch(video_id: str, req: StreamPrefetchRequest):
    """Start or replace bounded [start, end] preview stream prefetch."""
    return stream_proxy.start_prefetch(video_id, req.start, req.end)


@app.delete("/api/stream/{video_id}/prefetch")
def cancel_stream_prefetch(video_id: str):
    """Cancel any active preview stream prefetch for the given video."""
    return stream_proxy.cancel_prefetch(video_id)


@app.api_route("/api/stream/{video_id}/{track}", methods=["GET", "HEAD"])
async def proxy_stream_track(video_id: str, track: str, request: Request):
    """Proxy HTTP Range chunks for up-to-1080p preview video or audio tracks."""
    return await stream_proxy.proxy_track(
        video_id,
        track,
        request.headers.get("range"),
        method=request.method,
    )


# --- Frontend SPA Serving and Route Fallback ---

frontend_delivery.register_spa_routes(app)


