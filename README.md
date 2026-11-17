# RoomSetter AI

다각형(ㄱ자형, ㄷ자형, 꺾인 구조 등 임의의 폴리곤) 형태의 방을 웹 브라우저에서 직접 그리고 문·창문·콘센트를 배치한 뒤, 방의 용도와 원하는 가구를 자연어로 입력하면 **OpenAI Structured Outputs**와 **Google OR-Tools (CP-SAT)**를 이용해 최적의 가구 배치안 3가지를 추천해 주는 웹 애플리케이션입니다.

---

## 주요 기능

1. **다각형 방 빌더 (`RoomBuilder`)**
   - 10cm 단위 그리드 스냅 및 직교(90°) 스냅 토글 지원
   - 꼭짓점 클릭 기반 폴리곤 드로잉 및 첫 점 클릭 시 자동 닫힘
   - 각 벽면(Edge)의 실제 길이(cm) 실시간 표시
   - 벽면 클릭으로 **출입문(안/밖 열림 방향 및 회전 반경)**, **창문**, **콘센트** 추가 및 선분 위 드래그 이동

2. **자연어 가구 요구사항 파싱 (`/api/parse-requirements`)**
   - OpenAI API (`gpt-4o-mini` + Pydantic Structured Outputs)를 통해 자연어 입력을 가구 치수(`width_cm`, `depth_cm`), 통행 여유 공간(`clearance_front_cm`, `clearance_side_cm`), 배치 선호 속성(`against_wall`, `near_window`, `near_outlet`, `away_from_door`)으로 구조화

3. **다각형 기반 배치 최적화 엔진 (`/api/optimize-layout`)**
   - **Bounding Box + Void Masking**: `Shapely`를 이용해 외접 직사각형 내 방 밖 빈 공간(Void)과 출입문 회전 반경(Swing Arc)을 10cm 그리드 고정 장애물로 변환
   - **하드 제약 조건**: 가구 본체 + 여유 공간과 방 경계/고정 장애물 간 겹침 방지 (`AddNoOverlap2D`), 0°/90°/180°/270° 회전 지원
   - **소프트 제약 조건**: 벽면 밀착, 창문·콘센트 인접, 문 거리 확보 점수를 최대화하며 서로 유의미하게 다른 상위 3개 배치안 추출

4. **배치 결과 비교 뷰어 (`LayoutViewer`)**
   - 추천안 3가지를 탭으로 전환하며 비교
   - 가구 본체와 사람 통행용 여유 공간(Clearance Zone)을 반투명 가이드박스로 함께 시각화

---

## 기술 스택

- **Frontend**: React 18, TypeScript, Vite (Port `4000`), Tailwind CSS, Konva.js (`react-konva`)
- **Backend**: Python 3.10+, FastAPI, Pydantic v2, Shapely, Google OR-Tools (`ortools.sat.python.cp_model`), OpenAI Python SDK

---

## 프로젝트 구조

```text
roomsetter/
├── backend/
│   ├── main.py              # FastAPI 앱 및 OpenAI 파싱/최적화 API 엔드포인트
│   ├── solver.py            # Shapely Void 마스킹 + OR-Tools CP-SAT 배치 엔진
│   ├── requirements.txt
│   └── .env.example
└── frontend/
    ├── index.html
    ├── package.json
    ├── vite.config.ts       # 포트 4000 및 /api 프록시 설정
    ├── tailwind.config.js
    └── src/
        ├── App.tsx
        ├── api/client.ts
        ├── types/room.ts
        └── components/
            ├── RoomBuilder.tsx
            └── LayoutViewer.tsx
```

---

## 설치 및 실행 방법

### 1. 사전 준비
- Python 3.10 이상
- Node.js 18 이상
- OpenAI API Key

### 2. 백엔드 실행 (Port `8000`)

```powershell
cd backend
pip install -r requirements.txt

# 환경 변수 설정 (또는 backend/.env 파일 생성 후 OPENAI_API_KEY 입력)
$env:OPENAI_API_KEY="sk-your-openai-api-key"

uvicorn main:app --reload --port 8000
```

### 3. 프론트엔드 실행 (Port `4000`)

```powershell
cd frontend
npm install
npm run dev
```

실행 후 브라우저에서 `http://localhost:4000` 으로 접속합니다.

---

## API 엔드포인트

| Method | Endpoint | 설명 |
| :--- | :--- | :--- |
| `POST` | `/api/parse-requirements` | 자연어 방 용도 및 가구 요구사항을 구조화된 가구 스펙 JSON으로 변환 |
| `POST` | `/api/optimize-layout` | 다각형 방, 벽면 부착물, 가구 스펙을 기반으로 최적 배치안 최대 3개 반환 |
