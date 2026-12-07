import base64
import io
import json
import logging
import math
import os
import time
import urllib.request
from typing import List, Optional, Tuple

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from openai import OpenAI
from PIL import Image, ImageDraw, ImageEnhance, ImageOps
from pydantic import BaseModel, Field
from shapely.geometry import Polygon as ShapelyPolygon

from blueprint_cv import extract_wall_polygon_cv
from solver import (
    FurnitureSpec,
    LayoutCandidate,
    Point2D,
    WallFixture,
    optimize_room_layout,
)


load_dotenv()

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("roomsetter.llm")

app = FastAPI(title="FitSpace AI Polygon Layout API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class ParseRequirementsRequest(BaseModel):
    prompt: str = Field(..., min_length=2)
    room_size_summary: Optional[str] = None


class ParsedRequirementsResponse(BaseModel):
    room_purpose: str
    furniture: List[FurnitureSpec]


class InteriorWallSpec(BaseModel):
    id: str
    points: List[Point2D]


class SubRoomSpec(BaseModel):
    id: str
    label: str = ""
    polygon: List[Point2D]
    exclude_furniture: bool = False


class OptimizeLayoutRequest(BaseModel):
    polygon: List[Point2D]
    fixtures: List[WallFixture] = Field(default_factory=list)
    furniture: List[FurnitureSpec]
    interior_walls: List[List[Point2D]] = Field(default_factory=list)
    interior_wall_items: List[InteriorWallSpec] = Field(default_factory=list)
    sub_rooms: List[SubRoomSpec] = Field(default_factory=list)


class OptimizeLayoutResponse(BaseModel):
    layouts: List[LayoutCandidate]


class ParseBlueprintRequest(BaseModel):
    image_data_url: str = Field(..., min_length=20)
    reference_width_cm: Optional[int] = Field(default=None, ge=100, le=3000)
    reference_height_cm: Optional[int] = Field(default=None, ge=100, le=3000)
    notes: Optional[str] = None


class ImageBoundsCm(BaseModel):
    x_cm: float
    y_cm: float
    width_cm: float
    height_cm: float


class ParsedBlueprintResponse(BaseModel):
    polygon: List[Point2D]
    fixtures: List[WallFixture] = Field(default_factory=list)
    summary: str


class VisionSemanticOutput(BaseModel):
    width_segments_mm: List[int] = Field(
        default_factory=list,
        description="가로 방향 벽선을 따라 나뉘어 적힌 구간 치수(mm) 목록 (예: [900, 1800, 900])",
    )
    height_segments_mm: List[int] = Field(
        default_factory=list,
        description="세로 방향 벽선을 따라 나뉘어 적힌 구간 치수(mm) 목록 (예: [1200, 2000])",
    )
    room_width_mm: Optional[int] = Field(
        default=None,
        description="방 전체 가로 폭(mm). 구간 치수가 여러 개면 모두 합산한 값 (예: 3600)",
    )
    room_height_mm: Optional[int] = Field(
        default=None,
        description="방 전체 세로 깊이(mm). 구간 치수가 여러 개면 모두 합산한 값 (예: 3200)",
    )
    fixtures: List[WallFixture] = Field(default_factory=list)
    summary: str
    image_bounds_cm: Optional[ImageBoundsCm] = None


class VisionBlueprintOutput(BaseModel):
    vertices_norm: List[Point2D] = Field(
        ...,
        description="이미지 전체 기준 0~1000 정규화 좌표계의 방 꼭짓점 목록 (시계 또는 반시계 방향)",
    )
    width_segments_mm: List[int] = Field(default_factory=list)
    height_segments_mm: List[int] = Field(default_factory=list)
    room_width_mm: Optional[int] = Field(
        default=None,
        description="도면에서 읽거나 추정한 방 전체 가로 폭(mm). 예: 3600",
    )
    room_height_mm: Optional[int] = Field(
        default=None,
        description="도면에서 읽거나 추정한 방 전체 세로 깊이(mm). 예: 3200",
    )
    fixtures: List[WallFixture] = Field(default_factory=list)
    summary: str


def _snap10(val: float) -> float:
    return float(round(val / 10.0) * 10)


def _prepare_grid_overlay_image(image_data_url: str) -> Tuple[str, int, int]:
    """
    도면 이미지의 대비를 높이고 0~1000 정규화 좌표 그리드를 덧그려
    VLM이 꼭짓점 위치를 정확히 읽을 수 있도록 전처리합니다.
    """
    header, b64_data = image_data_url.split(",", 1)
    raw_bytes = base64.b64decode(b64_data)
    img = Image.open(io.BytesIO(raw_bytes)).convert("RGB")
    orig_w, orig_h = img.size

    # 선명도 및 대비 살짝 보정
    enhanced = ImageOps.autocontrast(img, cutoff=1)
    enhanced = ImageEnhance.Sharpness(enhanced).enhance(1.3)

    overlay = enhanced.copy()
    draw = ImageDraw.Draw(overlay, "RGBA")

    # 100 단위(0~1000) 격자선 그리기
    for step in range(100, 1000, 100):
        x = int(orig_w * step / 1000.0)
        y = int(orig_h * step / 1000.0)
        is_major = step % 200 == 0
        color = (37, 99, 235, 90) if is_major else (59, 130, 246, 45)
        draw.line([(x, 0), (x, orig_h)], fill=color, width=1)
        draw.line([(0, y), (orig_w, y)], fill=color, width=1)
        if is_major:
            draw.rectangle([x + 2, 2, x + 32, 16], fill=(255, 255, 255, 200))
            draw.text((x + 4, 3), str(step), fill=(30, 64, 175, 255))
            draw.rectangle([2, y + 2, 32, y + 16], fill=(255, 255, 255, 200))
            draw.text((4, y + 3), str(step), fill=(30, 64, 175, 255))

    buf = io.BytesIO()
    overlay.save(buf, format="JPEG", quality=90)
    out_b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/jpeg;base64,{out_b64}", orig_w, orig_h


def _orthogonalize_polygon(pts: List[Point2D], angle_tol_deg: float = 12.0) -> List[Point2D]:
    """거의 수평/수직인 벽면을 직각(90°)으로 정렬합니다."""
    if len(pts) < 3:
        return pts
    aligned = [Point2D(x=pts[0].x, y=pts[0].y)]
    tan_tol = math.tan(math.radians(angle_tol_deg))
    for i in range(1, len(pts)):
        prev = aligned[-1]
        cur = pts[i]
        dx = cur.x - prev.x
        dy = cur.y - prev.y
        if abs(dx) > 0 and abs(dy) / abs(dx) <= tan_tol:
            aligned.append(Point2D(x=cur.x, y=prev.y))
        elif abs(dy) > 0 and abs(dx) / abs(dy) <= tan_tol:
            aligned.append(Point2D(x=prev.x, y=cur.y))
        else:
            aligned.append(Point2D(x=cur.x, y=cur.y))

    # 마지막 점과 첫 점이 거의 수평/수직이면 첫 점 축에 맞춤
    first = aligned[0]
    last = aligned[-1]
    dx = first.x - last.x
    dy = first.y - last.y
    if abs(dx) > 0 and abs(dy) / abs(dx) <= tan_tol:
        aligned[-1] = Point2D(x=last.x, y=first.y)
    elif abs(dy) > 0 and abs(dx) / abs(dy) <= tan_tol:
        aligned[-1] = Point2D(x=first.x, y=last.y)
    return aligned


def _resolve_total_mm(total_mm: Optional[int], segments: List[int]) -> Optional[int]:
    """구간 치수(예: [900, 1800, 900])가 여러 개면 합산하여 전체 치수(mm)를 보정합니다."""
    valid_segs = [int(s) for s in segments if 100 <= int(s) <= 20000]
    seg_sum = sum(valid_segs) if len(valid_segs) >= 2 else (valid_segs[0] if valid_segs else None)
    if seg_sum is not None and (total_mm is None or total_mm < 1000 or (len(valid_segs) >= 2 and total_mm < seg_sum)):
        return seg_sum
    return total_mm


def _normalize_vision_blueprint(
    vision: VisionBlueprintOutput,
    img_w: int,
    img_h: int,
    ref_w: Optional[int],
    ref_h: Optional[int],
) -> ParsedBlueprintResponse:
    raw_px: List[Point2D] = []
    for p in vision.vertices_norm:
        nx = min(1000.0, max(0.0, float(p.x)))
        ny = min(1000.0, max(0.0, float(p.y)))
        px = (nx / 1000.0) * img_w
        py = (ny / 1000.0) * img_h
        if not raw_px or math.hypot(px - raw_px[-1].x, py - raw_px[-1].y) > 5.0:
            raw_px.append(Point2D(x=px, y=py))

    if len(raw_px) >= 2 and math.hypot(raw_px[0].x - raw_px[-1].x, raw_px[0].y - raw_px[-1].y) <= 5.0:
        raw_px.pop()

    if len(raw_px) < 3:
        raise ValueError("도면에서 유효한 다각형 방(최소 3개 꼭짓점)을 추출하지 못했습니다.")

    aligned_px = _orthogonalize_polygon(raw_px)

    min_px = min(p.x for p in aligned_px)
    max_px = max(p.x for p in aligned_px)
    min_py = min(p.y for p in aligned_px)
    max_py = max(p.y for p in aligned_px)
    span_px_x = max(10.0, max_px - min_px)
    span_px_y = max(10.0, max_py - min_py)

    # 목표 실측 크기(cm) 결정: 사용자 입력 우선 -> VLM mm 추정치 -> 비율 기반 기본 360cm
    target_w_cm: Optional[float] = float(ref_w) if ref_w else None
    target_h_cm: Optional[float] = float(ref_h) if ref_h else None

    resolved_w_mm = _resolve_total_mm(vision.room_width_mm, vision.width_segments_mm)
    resolved_h_mm = _resolve_total_mm(vision.room_height_mm, vision.height_segments_mm)
    if target_w_cm is None and resolved_w_mm and resolved_w_mm >= 1000:
        target_w_cm = resolved_w_mm / 10.0
    if target_h_cm is None and resolved_h_mm and resolved_h_mm >= 1000:
        target_h_cm = resolved_h_mm / 10.0

    if target_w_cm is not None and target_h_cm is not None:
        scale_x = target_w_cm / span_px_x
        scale_y = target_h_cm / span_px_y
    elif target_w_cm is not None:
        scale_x = target_w_cm / span_px_x
        scale_y = scale_x
    elif target_h_cm is not None:
        scale_y = target_h_cm / span_px_y
        scale_x = scale_y
    else:
        scale_x = 360.0 / span_px_x
        scale_y = scale_x

    normalized_pts: List[Point2D] = []
    for p in aligned_px:
        x_cm = _snap10((p.x - min_px) * scale_x) + 60.0
        y_cm = _snap10((p.y - min_py) * scale_y) + 60.0
        if not normalized_pts or (normalized_pts[-1].x != x_cm or normalized_pts[-1].y != y_cm):
            normalized_pts.append(Point2D(x=x_cm, y=y_cm))

    if len(normalized_pts) >= 2 and normalized_pts[0] == normalized_pts[-1]:
        normalized_pts.pop()

    poly = ShapelyPolygon([(p.x, p.y) for p in normalized_pts])
    if not poly.is_valid or poly.area < 1000:
        raise ValueError("추출된 방 다각형이 유효하지 않거나 너무 작습니다. 다른 도면이나 기준 치수를 입력해 주세요.")

    image_bounds = ImageBoundsCm(
        x_cm=round(60.0 - min_px * scale_x, 1),
        y_cm=round(60.0 - min_py * scale_y, 1),
        width_cm=round(img_w * scale_x, 1),
        height_cm=round(img_h * scale_y, 1),
    )

    n = len(normalized_pts)
    valid_fixtures: List[WallFixture] = []
    for idx, fix in enumerate(vision.fixtures):
        if fix.edge_index < 0 or fix.edge_index >= n:
            continue
        p1 = normalized_pts[fix.edge_index]
        p2 = normalized_pts[(fix.edge_index + 1) % n]
        edge_len = math.hypot(p2.x - p1.x, p2.y - p1.y)
        if edge_len < 30:
            continue

        ratio = min(0.92, max(0.08, float(fix.offset_ratio)))
        if fix.type == "outlet":
            width_cm = 20.0
        else:
            default_w = 90.0 if fix.type == "door" else 140.0
            raw_w = fix.width_cm if fix.width_cm > 0 else default_w
            if raw_w >= 450:
                raw_w = raw_w / 10.0
            width_cm = min(max(40.0, _snap10(raw_w)), max(40.0, _snap10(edge_len * 0.9)))

        valid_fixtures.append(
            WallFixture(
                id=fix.id or f"bp_fix_{idx + 1}",
                type=fix.type,
                edge_index=fix.edge_index,
                offset_ratio=round(ratio, 3),
                width_cm=width_cm,
                swing_direction=fix.swing_direction,
                hinge_side=fix.hinge_side,
            )
        )

    return ParsedBlueprintResponse(
        polygon=normalized_pts,
        fixtures=valid_fixtures,
        summary=vision.summary,
        image_bounds_cm=image_bounds,
    )


class LlmStatusResponse(BaseModel):
    provider: str
    text_model: str
    vision_models: List[str]
    base_url: Optional[str] = None
    ollama_reachable: Optional[bool] = None
    model_installed: Optional[bool] = None
    installed_models: List[str] = Field(default_factory=list)


def _resolve_llm_settings() -> Tuple[str, Optional[str], str, List[str], str]:
    """환경 변수에서 현재 LLM 제공자/엔드포인트/모델 설정을 읽어옵니다."""
    provider = os.environ.get("LLM_PROVIDER", "").strip().lower()
    base_url = os.environ.get("LLM_BASE_URL", "").strip()

    if provider == "ollama" or (base_url and "11434" in base_url):
        resolved_base_url = base_url or "http://localhost:11434/v1"
        api_key = (
            os.environ.get("LLM_API_KEY")
            or os.environ.get("OPENAI_API_KEY")
            or "ollama"
        )
        text_model = os.environ.get("LLM_MODEL", "qwen2.5:7b").strip()
        vision_raw = os.environ.get("LLM_VISION_MODEL", "gemma3:4b")
        vision_models = [m.strip() for m in vision_raw.split(",") if m.strip()]
        return "Ollama", resolved_base_url, text_model, vision_models, api_key

    api_key = os.environ.get("OPENAI_API_KEY", "").strip()
    text_model = os.environ.get("LLM_MODEL", "gpt-4o-mini").strip()
    vision_raw = os.environ.get("LLM_VISION_MODEL", "gpt-4.1,gpt-4o")
    vision_models = [m.strip() for m in vision_raw.split(",") if m.strip()]
    return "OpenAI", base_url or None, text_model, vision_models, api_key


def _get_llm_config() -> Tuple[OpenAI, str, List[str], str]:
    """
    환경 변수에 따라 OpenAI API 또는 로컬 Ollama(OpenAI 호환 API) 클라이언트와
    텍스트/비전 모델 목록을 반환합니다.
    """
    provider_label, base_url, text_model, vision_models, api_key = _resolve_llm_settings()

    if provider_label == "Ollama":
        return OpenAI(api_key=api_key, base_url=base_url), text_model, vision_models, "Ollama"

    if not api_key:
        raise HTTPException(
            status_code=500,
            detail="OPENAI_API_KEY 환경 변수가 설정되지 않았습니다. (로컬 Ollama 사용 시 LLM_PROVIDER=ollama 설정)",
        )
    client = OpenAI(api_key=api_key, base_url=base_url) if base_url else OpenAI(api_key=api_key)
    return client, text_model, vision_models, "OpenAI"


@app.on_event("startup")
def _log_startup_llm_config():
    provider_label, base_url, text_model, vision_models, _ = _resolve_llm_settings()
    logger.info(
        "[LLM Config] provider=%s text_model=%s vision_models=%s base_url=%s",
        provider_label,
        text_model,
        ",".join(vision_models),
        base_url or "https://api.openai.com/v1",
    )


@app.get("/api/llm-status", response_model=LlmStatusResponse)
def get_llm_status():
    """현재 활성화된 LLM 제공자, 모델명 및 로컬 Ollama 연결 상태를 반환합니다."""
    provider_label, base_url, text_model, vision_models, _ = _resolve_llm_settings()
    ollama_reachable: Optional[bool] = None
    model_installed: Optional[bool] = None
    installed_models: List[str] = []

    if provider_label == "Ollama" and base_url:
        tags_url = base_url.rstrip("/")
        if tags_url.endswith("/v1"):
            tags_url = tags_url[:-3]
        tags_url = f"{tags_url}/api/tags"
        try:
            with urllib.request.urlopen(tags_url, timeout=1.5) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                installed_models = [
                    m.get("name", "") for m in data.get("models", []) if m.get("name")
                ]
                ollama_reachable = True
                model_installed = any(
                    m == text_model or m.split(":")[0] == text_model.split(":")[0] and text_model in m
                    for m in installed_models
                )
        except Exception:
            ollama_reachable = False
            model_installed = False

    return LlmStatusResponse(
        provider=provider_label,
        text_model=text_model,
        vision_models=vision_models,
        base_url=base_url,
        ollama_reachable=ollama_reachable,
        model_installed=model_installed,
        installed_models=installed_models,
    )


@app.post("/api/parse-requirements", response_model=ParsedRequirementsResponse)
def parse_requirements(req: ParseRequirementsRequest):
    """
    사용자의 자연어 방 용도 및 가구 요구사항을
    Structured Outputs(Pydantic JSON Schema)로 파싱합니다.
    """
    client, text_model, _, provider_label = _get_llm_config()
    system_instruction = (
        "당신은 실내 건축 및 가구 배치 전문가입니다. "
        "사용자의 자연어 설명을 분석하여 필요한 가구 목록과 현실적인 치수(cm 단위, 10의 배수 권장), "
        "통행 여유 공간(clearance_front_cm, clearance_side_cm), "
        "배치 선호 속성(against_wall, near_window, near_outlet, away_from_door)을 추출하세요. "
        "여유 공간은 좁은 방에서도 배치가 가능하도록 최소한의 필수 공간만 지정하세요: "
        "1) 책상·행거·옷장·소파·책장·수납장은 양옆을 벽이나 다른 가구에 붙일 수 있으므로 clearance_side_cm는 반드시 0으로 설정하고, clearance_front_cm만 40~50cm로 설정하세요. "
        "2) 침대는 한쪽 옆면만 열려 있으면 되므로 clearance_side_cm는 40cm(한쪽 통로), clearance_front_cm는 0~10cm로 설정하세요. "
        "3) 러그·카펫 등 바닥에 까는 아이템은 is_floor_item을 true로 설정하고 clearance_front_cm=0, clearance_side_cm=0으로 설정하세요. "
        "4) 사용자가 직접 말하지 않은 가구라도 [방 크기 정보]를 확인해 공간에 여유가 있다면, 방 용도에 어울리는 실용적인 보조 가구(예: 소파, 책장, 행거, 사이드 테이블, 러그 등)를 1~3개 추가로 포함하세요. "
        "단, 통행과 문 열림 공간이 충분히 남도록 전체 가구 면적이 방 면적의 약 45~55%를 넘지 않게 적정 크기로 구성하세요. "
        "각 가구의 id는 영문 소문자 스네이크 케이스(예: queen_bed, dual_monitor_desk, side_table)로 고유하게 지정하세요."
    )

    user_content = req.prompt
    if req.room_size_summary:
        user_content = f"[방 크기 정보: {req.room_size_summary}]\n요청사항: {req.prompt}"

    t0 = time.perf_counter()
    logger.info("[parse-requirements] start provider=%s model=%s", provider_label, text_model)
    try:
        completion = client.beta.chat.completions.parse(
            model=text_model,
            messages=[
                {"role": "system", "content": system_instruction},
                {"role": "user", "content": user_content},
            ],
            response_format=ParsedRequirementsResponse,
            temperature=0.2,
        )
        parsed = completion.choices[0].message.parsed
        if parsed is None:
            raise ValueError("응답을 구조화된 스키마로 파싱하지 못했습니다.")
        logger.info(
            "[parse-requirements] done provider=%s model=%s elapsed=%.2fs items=%d",
            provider_label,
            text_model,
            time.perf_counter() - t0,
            len(parsed.furniture),
        )
        return parsed
    except Exception as exc:
        logger.error(
            "[parse-requirements] failed provider=%s model=%s elapsed=%.2fs err=%s",
            provider_label,
            text_model,
            time.perf_counter() - t0,
            exc,
        )
        raise HTTPException(status_code=500, detail=f"{provider_label} 파싱 실패: {str(exc)}")


@app.post("/api/optimize-layout", response_model=OptimizeLayoutResponse)
def optimize_layout(req: OptimizeLayoutRequest):
    """
    다각형 방, 벽면 부착물(문/창문/콘센트), 가구 스펙을 받아
    OR-Tools CP-SAT 엔진으로 최적 배치안 최대 3개를 반환합니다.
    """
    try:
        layouts = optimize_room_layout(
            polygon=req.polygon,
            fixtures=req.fixtures,
            furniture=req.furniture,
            top_k=3,
            interior_walls=req.interior_walls,
            interior_wall_items=req.interior_wall_items,
            sub_rooms=req.sub_rooms,
        )
        if not layouts:
            raise HTTPException(
                status_code=422,
                detail="현재 방 크기와 제약 조건 내에 모든 가구를 배치할 수 없습니다.",
            )
        return OptimizeLayoutResponse(layouts=layouts)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"최적화 엔진 오류: {str(exc)}")


@app.post("/api/parse-blueprint", response_model=ParsedBlueprintResponse)
def parse_blueprint(req: ParseBlueprintRequest):
    """
    설계도/평면도 이미지(JPG/PNG 등)를 Vision 모델로 분석하여
    다각형 방 꼭짓점(cm)과 벽면 부착물(문/창문/콘센트)을 자동 추출합니다.
    """
    if not req.image_data_url.startswith("data:image/"):
        raise HTTPException(
            status_code=400,
            detail="올바른 이미지 데이터 URL(data:image/...)이 필요합니다.",
        )

    client, _, vision_models, provider_label = _get_llm_config()
    t0 = time.perf_counter()

    try:
        cv_vertices, cv_annotated_url, img_w, img_h = extract_wall_polygon_cv(req.image_data_url)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"이미지 디코딩 실패: {str(exc)}")

    hint_parts = []
    if req.reference_width_cm:
        hint_parts.append(f"방 전체 가로 폭 참고값: {req.reference_width_cm * 10}mm ({req.reference_width_cm}cm)")
    if req.reference_height_cm:
        hint_parts.append(f"방 전체 세로 깊이 참고값: {req.reference_height_cm * 10}mm ({req.reference_height_cm}cm)")
    if req.notes and req.notes.strip():
        hint_parts.append(f"사용자 메모: {req.notes.strip()}")

    # 1) OpenCV가 벽체 다각형을 성공적으로 추출한 경우: AI는 치수 + E0..En 부착물 의미 판독만 수행
    if cv_vertices is not None and len(cv_vertices) >= 3:
        logger.info(
            "[parse-blueprint] CV polygon extracted vertices=%d provider=%s models=%s",
            len(cv_vertices),
            provider_label,
            ",".join(vision_models),
        )
        semantic_instruction = (
            "당신은 건축 평면도(Floor Plan) 판독 전문가입니다. "
            "입력 이미지에는 OpenCV가 추출한 방 벽체 다각형(파란색 선)과 각 벽면 번호(E0, E1, E2, ...)가 이미 표시되어 있습니다.\n"
            "당신의 임무는 이미지에서 다음 의미 정보만 정확히 읽는 것입니다:\n"
            "1) 치수 판독 (mm 단위): 도면 숫자는 기본적으로 mm 단위(예: 3600, 900)입니다. "
            "만약 한쪽 벽(가로 또는 세로)을 따라 치수가 여러 구간으로 나뉘어 적혀 있다면(예: 900, 1800, 900), "
            "하나만 읽지 말고 해당 방향의 모든 구간 치수를 width_segments_mm / height_segments_mm 리스트에 적은 뒤 합산하여 room_width_mm / room_height_mm에 입력하세요.\n"
            "2) fixtures: 이미지에 표시된 벽면 번호 E0, E1, ... 를 보고 각 문(door), 창문(window), 콘센트(outlet)가 어느 edge_index(예: E0 -> 0)에 있는지 찾으세요. "
            "offset_ratio는 해당 벽면의 0.0~1.0 중심 위치, width_cm은 cm 단위(문 90, 창문 150)로 입력하세요.\n"
            "3) summary: 추출된 방 형태, 추정 크기(cm), 문/창문 개수를 한국어 1문장으로 요약하세요."
        )
        semantic_user_text = (
            f"파란색 벽선과 E0~E{len(cv_vertices) - 1} 라벨을 기준으로 치수(mm)와 문/창문/콘센트 위치를 판독해 주세요."
            + ("\n" + "\n".join(hint_parts) if hint_parts else "")
        )
        try:
            semantic_parsed = None
            last_err = None
            for model_name in vision_models:
                try:
                    completion = client.beta.chat.completions.parse(
                        model=model_name,
                        messages=[
                            {"role": "system", "content": semantic_instruction},
                            {
                                "role": "user",
                                "content": [
                                    {"type": "text", "text": semantic_user_text},
                                    {
                                        "type": "image_url",
                                        "image_url": {
                                            "url": cv_annotated_url,
                                            "detail": "high",
                                        },
                                    },
                                ],
                            },
                        ],
                        response_format=VisionSemanticOutput,
                        temperature=0.0,
                    )
                    semantic_parsed = completion.choices[0].message.parsed
                    if semantic_parsed is not None:
                        break
                except Exception as model_exc:
                    last_err = model_exc
                    continue

            if semantic_parsed is None:
                raise ValueError(f"도면 의미 판독 실패: {last_err}")

            resolved_w_mm = _resolve_total_mm(semantic_parsed.room_width_mm, semantic_parsed.width_segments_mm)
            resolved_h_mm = _resolve_total_mm(semantic_parsed.room_height_mm, semantic_parsed.height_segments_mm)
            combined = VisionBlueprintOutput(
                vertices_norm=[Point2D(x=x, y=y) for x, y in cv_vertices],
                width_segments_mm=semantic_parsed.width_segments_mm,
                height_segments_mm=semantic_parsed.height_segments_mm,
                room_width_mm=resolved_w_mm,
                room_height_mm=resolved_h_mm,
                fixtures=semantic_parsed.fixtures,
                summary=f"[OpenCV+AI] {semantic_parsed.summary}",
            )
            logger.info(
                "[parse-blueprint] done mode=CV+AI provider=%s elapsed=%.2fs",
                provider_label,
                time.perf_counter() - t0,
            )
            return _normalize_vision_blueprint(
                combined, img_w, img_h, req.reference_width_cm, req.reference_height_cm
            )
        except HTTPException:
            raise
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc))
        except Exception as exc:
            raise HTTPException(status_code=500, detail=f"도면 분석 실패: {str(exc)}")

    # 2) OpenCV 윤곽선 추출 실패 시 기존 VLM 격자 방식으로 폴백
    logger.info("[parse-blueprint] CV polygon not found, falling back to grid VLM")
    try:
        grid_image_url, img_w, img_h = _prepare_grid_overlay_image(req.image_data_url)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"이미지 디코딩 실패: {str(exc)}")

    system_instruction = (
        "당신은 건축 평면도/설계도(Floor Plan)를 정밀하게 판독하는 전문가입니다. "
        "입력 이미지에는 위치 판독을 돕기 위해 0~1000 정규화 좌표 격자(파란색 눈금선)가 덧그려져 있습니다.\n"
        "당신의 임무는 이미지에서 방의 내벽(실내 경계) 다각형 꼭짓점(vertices_norm)과 벽면 부착물(fixtures)을 정확히 읽는 것입니다.\n"
        "규칙:\n"
        "1) vertices_norm: 이미지 왼쪽 위를 (0, 0), 오른쪽 아래를 (1000, 1000)으로 보았을 때, "
        "파란색 격자 눈금을 참고하여 방의 실제 벽면 모서리 꼭짓점을 시계 또는 반시계 순서로 정확히 지정하세요. "
        "내부 가구(침대, 책상, 변기, 싱크대) 선이나 치수 보조선은 무시하고, **실제 방을 둘러싼 벽선(두꺼운 검은 선/벽체 경계)**을 따라가세요. "
        "외벽에서 방 안쪽으로 튀어나온 가벽·날개벽·기둥(예: 현관 파티션 벽, 꺾인 벽체)이 있다면 그 둘레를 따라 안쪽으로 꺾어 들어갔다 나오는 꼭짓점도 함께 포함하세요.\n"
        "2) 치수 판독 (mm 단위): 건축 도면의 숫자는 기본적으로 **mm 단위**(예: 3600 = 3600mm, 900 = 900mm)입니다. "
        "도면에 적힌 치수를 읽어 방의 전체 가로 폭(room_width_mm)과 세로 깊이(room_height_mm)를 mm 단위 정수로 입력하세요. "
        "치수가 없으면 일반 주거 방 기준(3000~4500mm)으로 추정하세요.\n"
        "3) fixtures: 각 벽면 선분 i는 vertices_norm[i]에서 vertices_norm[(i+1)%N]으로 이어집니다. "
        "edge_index는 해당 벽의 인덱스, offset_ratio는 0.0~1.0 사이의 중심 위치 비율입니다. "
        "width_cm은 cm 단위(예: 문 90, 창문 150)로 입력하세요. "
        "문의 경우 도면의 여닫이 호(arc) 방향을 보고 swing_direction(inward/outward)과 hinge_side(left/right)를 추정하세요.\n"
        "4) summary: 추출된 방 형태, 추정 크기(cm), 문/창문 개수를 한국어 1문장으로 요약하세요."
    )

    user_text = (
        "이미지의 파란색 0~1000 격자 눈금을 기준으로 방 벽면 꼭짓점(vertices_norm)과 치수(mm), 문/창문을 정밀하게 추출해 주세요."
        + ("\n" + "\n".join(hint_parts) if hint_parts else "")
    )

    try:
        parsed = None
        last_err = None
        for model_name in vision_models:
            try:
                completion = client.beta.chat.completions.parse(
                    model=model_name,
                    messages=[
                        {"role": "system", "content": system_instruction},
                        {
                            "role": "user",
                            "content": [
                                {"type": "text", "text": user_text},
                                {
                                    "type": "image_url",
                                    "image_url": {
                                        "url": grid_image_url,
                                        "detail": "high",
                                    },
                                },
                            ],
                        },
                    ],
                    response_format=VisionBlueprintOutput,
                    temperature=0.0,
                )
                parsed = completion.choices[0].message.parsed
                if parsed is not None:
                    break
            except Exception as model_exc:
                last_err = model_exc
                continue

        if parsed is None:
            raise ValueError(f"도면 응답을 구조화된 스키마로 파싱하지 못했습니다: {last_err}")
        return _normalize_vision_blueprint(
            parsed, img_w, img_h, req.reference_width_cm, req.reference_height_cm
        )
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"도면 분석 실패: {str(exc)}")
