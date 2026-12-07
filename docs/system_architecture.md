# RoomSetter AI — 시스템 설계도 (System Architecture)

> **생성형 AI(OpenAI Structured Outputs & Vision)**와 **수리적 최적화 엔진(Shapely + Google OR-Tools CP-SAT)**을 결합한 다각형 방 가구 배치 추천 시스템의 아키텍처 문서입니다.

---

## 1. 전체 시스템 아키텍처 (System Architecture)

```mermaid
flowchart LR
    subgraph FE["Frontend (React 18 · TypeScript · Vite :4000)"]
        RB["RoomBuilder (Konva.js)<br/>• 10cm 그리드/직교 스냅<br/>• 다각형 방 및 문·창문·콘센트 배치<br/>• 평면도 이미지 업로드"]
        NL["자연어 요구사항 입력<br/>• 방 용도 및 희망 가구 입력"]
        LV["LayoutViewer (Konva.js)<br/>• 상위 3개 배치안 탭 비교<br/>• 가구 본체 + 통행 여유 공간 시각화"]
    end

    subgraph BE["Backend API (FastAPI · Pydantic v2 :8000)"]
        EP1["POST /api/parse-blueprint<br/>(PIL 전처리 + 평면도 구조화)"]
        EP2["POST /api/parse-requirements<br/>(자연어 요구사항 파싱)"]
        EP3["POST /api/optimize-layout<br/>(최적 배치안 탐색)"]
    end

    subgraph AI["Generative AI (OpenAI API)"]
        OAI_V["OpenAI Vision<br/>• 평면도 꼭짓점·부착물 추출"]
        OAI_S["gpt-4o-mini + Structured Outputs<br/>• 가구 치수(cm)·여유공간·선호속성 JSON화"]
    end

    subgraph OPT["Optimization Engine (solver.py)"]
        SHP["Shapely Void Masking<br/>• 방 외부 빈 공간(Void) & 문 회전 반경<br/>• 10cm 그리드 고정 장애물 변환"]
        SAT["Google OR-Tools (CP-SAT)<br/>• 하드 제약: AddNoOverlap2D, 90° 단위 회전<br/>• 소프트 제약: 벽/창문/콘센트/문 거리 점수<br/>• 상위 3개 유의미한 배치안 추출"]
    end

    RB -->|평면도 이미지| EP1
    EP1 <-->|Vision JSON| OAI_V
    NL -->|자연어 프롬프트| EP2
    EP2 <-->|Pydantic 스키마| OAI_S
    RB -->|다각형 + 부착물| EP3
    EP2 -->|FurnitureSpec JSON| EP3
    EP3 --> SHP --> SAT --> EP3
    EP3 -->|LayoutCandidate × 3| LV
```

---

## 2. 핵심 처리 흐름 (Data Flow)

```mermaid
sequenceDiagram
    actor User as 사용자
    participant FE as Frontend (React + Konva)
    participant BE as Backend (FastAPI)
    participant OAI as OpenAI API
    participant Solver as Shapely + OR-Tools

    alt 평면도 이미지 업로드 시 (선택)
        User->>FE: 평면도 이미지 업로드
        FE->>BE: POST /api/parse-blueprint
        BE->>OAI: PIL 전처리 이미지 + Vision 요청
        OAI-->>BE: 정규화된 꼭짓점/문/창문 JSON
        BE-->>FE: 다각형 좌표 및 부착물 반환
    end

    User->>FE: 다각형 방/부착물 확인 + 자연어 가구 요청 입력
    FE->>BE: POST /api/parse-requirements
    BE->>OAI: gpt-4o-mini (Structured Outputs)
    OAI-->>BE: FurnitureSpec 리스트 반환
    BE-->>FE: 구조화된 가구 스펙 확인

    FE->>BE: POST /api/optimize-layout
    BE->>Solver: 다각형, 부착물, 가구 스펙 전달
    Solver->>Solver: Shapely Void Masking (10cm 그리드)
    Solver->>Solver: CP-SAT 하드/소프트 제약 최적화
    Solver-->>BE: 상위 3개 배치안 (LayoutCandidate)
    BE-->>FE: 배치 결과 반환 및 LayoutViewer 시각화
```

---

## 3. 계층별 주요 기술 스택

| 계층 | 구성 요소 | 역할 |
| :--- | :--- | :--- |
| **Frontend** | React 18, TypeScript, Vite, Tailwind CSS, `react-konva` | 다각형 방 에디터(`RoomBuilder`) 및 배치안 비교 뷰어(`LayoutViewer`) |
| **Backend API** | Python 3.10+, FastAPI, Pydantic v2, Pillow(PIL) | REST API 제공, 이미지 전처리, 입출력 스키마 검증 |
| **Generative AI** | OpenAI API (`gpt-4o-mini`, Structured Outputs, Vision) | 자연어 요구사항의 가구 스펙 JSON 변환 및 평면도 이미지 파싱 |
| **Optimization** | Shapely, Google OR-Tools (`cp_model`) | 다각형 Void 마스킹, 비겹침·회전·선호도 제약 기반 최적 배치 탐색 |
