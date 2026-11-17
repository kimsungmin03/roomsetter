import os
from typing import List

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from openai import OpenAI
from pydantic import BaseModel, Field

from solver import (
    FurnitureSpec,
    LayoutCandidate,
    Point2D,
    WallFixture,
    optimize_room_layout,
)


load_dotenv()

app = FastAPI(title="RoomSetter AI Polygon Layout API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class ParseRequirementsRequest(BaseModel):
    prompt: str = Field(..., min_length=2)


class ParsedRequirementsResponse(BaseModel):
    room_purpose: str
    furniture: List[FurnitureSpec]


class OptimizeLayoutRequest(BaseModel):
    polygon: List[Point2D]
    fixtures: List[WallFixture] = Field(default_factory=list)
    furniture: List[FurnitureSpec]


class OptimizeLayoutResponse(BaseModel):
    layouts: List[LayoutCandidate]


@app.post("/api/parse-requirements", response_model=ParsedRequirementsResponse)
def parse_requirements(req: ParseRequirementsRequest):
    """
    사용자의 자연어 방 용도 및 가구 요구사항을
    OpenAI Structured Outputs(Pydantic JSON Schema)로 파싱합니다.
    """
    api_key = os.environ.get("OPENAI_API_KEY")
    if not api_key:
        raise HTTPException(
            status_code=500,
            detail="OPENAI_API_KEY 환경 변수가 설정되지 않았습니다.",
        )

    client = OpenAI(api_key=api_key)
    system_instruction = (
        "당신은 실내 건축 및 가구 배치 전문가입니다. "
        "사용자의 자연어 설명을 분석하여 필요한 가구 목록과 현실적인 치수(cm 단위, 10의 배수 권장), "
        "사람 통행에 필요한 여유 공간(clearance_front_cm, clearance_side_cm), "
        "배치 선호 속성(against_wall, near_window, near_outlet, away_from_door)을 추출하세요. "
        "각 가구의 id는 영문 소문자 스네이크 케이스(예: queen_bed, dual_monitor_desk)로 고유하게 지정하세요."
    )

    try:
        completion = client.beta.chat.completions.parse(
            model="gpt-4o-mini",
            messages=[
                {"role": "system", "content": system_instruction},
                {"role": "user", "content": req.prompt},
            ],
            response_format=ParsedRequirementsResponse,
            temperature=0.2,
        )
        parsed = completion.choices[0].message.parsed
        if parsed is None:
            raise ValueError("응답을 구조화된 스키마로 파싱하지 못했습니다.")
        return parsed
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"OpenAI 파싱 실패: {str(exc)}")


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
