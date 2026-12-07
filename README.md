# RoomSetter (FitSpace AI)

다각형(ㄱ자형, ㄷ자형, 꺾인 구조 등 임의의 폴리곤) 형태의 방을 웹 브라우저에서 직접 그리거나 평면도 이미지를 업로드한 뒤, 방의 용도와 원하는 가구를 자연어로 입력하면 **생성형 AI(OpenAI / Ollama)**와 **수리적 최적화 엔진(Shapely + Google OR-Tools CP-SAT)**을 이용해 최적의 가구 배치안 최대 3가지를 추천해 주는 웹 애플리케이션입니다.

![RoomSetter App Screenshot](docs/app_screenshot.png)

---

## 주요 기능

1. **다각형 방 빌더 (`RoomBuilder`)**
   - 10cm 단위 그리드 스냅 및 직교(90°) 스냅 토글 지원
   - 꼭짓점 클릭 기반 폴리곤 드로잉 및 각 벽면 실제 길이(cm) 실시간 표시
   - 내부 가벽(`interior_walls`) 및 서브 공간(`sub_rooms`, 가구 배치 제외 영역 설정 가능) 지원
   - 벽면 클릭으로 **출입문(안/밖 열림 방향 및 회전 반경)**, **창문**, **콘센트** 추가 및 드래그 이동

2. **평면도 이미지 자동 인식 (`/api/parse-blueprint`, `BlueprintUploadModal`)**
   - 평면도 이미지를 업로드하면 **OpenCV (`blueprint_cv.py`)** 기반 벽체 폴리곤 추출과 **Vision LLM** 시맨틱 파싱(치수, 문, 창문)을 결합해 방 구조와 부착물을 자동 생성

3. **자연어 가구 요구사항 파싱 (`/api/parse-requirements`)**
   - **OpenAI API (`gpt-4o-mini` + Structured Outputs)** 또는 **로컬 Ollama**를 통해 자연어 입력을 가구 치수(`width_cm`, `depth_cm`), 통행 여유 공간(`clearance_front_cm`, `clearance_side_cm`), 배치 선호 속성(`against_wall`, `near_window`, `near_outlet`, `away_from_door`) JSON으로 구조화

4. **다각형 기반 배치 최적화 엔진 (`/api/optimize-layout`, `solver.py`)**
   - **Bounding Box + Void Masking**: `Shapely`를 이용해 방 외부 빈 공간(Void), 제외 서브 공간, 출입문 회전 반경(Swing Arc)을 10cm 그리드 고정 장애물로 변환
   - **하드 제약 조건**: 가구 본체 + 통행 여유 공간과 방 경계/고정 장애물 간 겹침 방지 (`AddNoOverlap2D`), 0°/90°/180°/270° 회전 지원
   - **소프트 제약 조건**: 벽면 밀착, 창문·콘센트 인접, 문 거리 확보 점수를 최대화하며 서로 유의미하게 다른 상위 3개 배치안 추출

5. **배치 결과 비교 뷰어 (`LayoutViewer`, `FurniturePreview`)**
   - 추천안 최대 3가지를 탭으로 전환하며 비교
   - 가구 본체와 사람 통행용 여유 공간(Clearance Zone)을 함께 시각화

---

## 기술 스택

- **Frontend**: React 18, TypeScript, Vite (Port `4000`), Tailwind CSS, Konva.js (`react-konva`)
- **Backend**: Python 3.10+, FastAPI, Pydantic v2, Pillow (PIL), OpenCV (`opencv-python-headless`), NumPy
- **Optimization**: Shapely, Google OR-Tools (`ortools.sat.python.cp_model`)
- **AI / LLM**: OpenAI Python SDK (Structured Outputs & Vision) / Ollama (OpenAI-compatible endpoint)

---

## 프로젝트 구조

```text
roomsetter/
├── start.bat                        # Windows 원클릭 백엔드/프론트엔드 실행 스크립트
├── docs/
│   ├── app_screenshot.png
│   ├── presentation.html
│   ├── system_architecture.jpg
│   └── system_architecture.md       # 시스템 아키텍처 및 데이터 흐름 문서
├── backend/
│   ├── main.py                      # FastAPI 앱 및 파싱/최적화/평면도 API 엔드포인트
│   ├── solver.py                    # Shapely Void 마스킹 + OR-Tools CP-SAT 배치 엔진
│   ├── blueprint_cv.py              # OpenCV 기반 평면도 벽체 폴리곤 추출
│   ├── requirements.txt
│   └── .env.example
└── frontend/
    ├── index.html
    ├── package.json
    ├── vite.config.ts               # 포트 4000 및 /api 프록시 설정
    ├── tailwind.config.js
    ├── public/furniture/
    └── src/
        ├── App.tsx
        ├── api/client.ts
        ├── types/room.ts
        └── components/
            ├── RoomBuilder.tsx
            ├── LayoutViewer.tsx
            ├── BlueprintUploadModal.tsx
            └── FurniturePreview.tsx
```

---

## 설치 및 실행 방법

### 1. 사전 준비
- Python 3.10 이상
- Node.js 18 이상
- OpenAI API Key (또는 로컬 Ollama 실행 환경)

### 2. 의존성 설치 및 환경 변수 설정

```powershell
# 백엔드 패키지 설치
cd backend
pip install -r requirements.txt

# 프론트엔드 패키지 설치
cd ..\frontend
npm install
```

`backend/.env.example`을 참고하여 `backend/.env` 파일을 생성합니다.

```env
# 1) OpenAI API 사용 시 (기본값)
OPENAI_API_KEY=sk-your-openai-api-key-here

# 2) 로컬 Ollama 사용 시 아래 주석을 해제하세요
# LLM_PROVIDER=ollama
# LLM_BASE_URL=http://localhost:11434/v1
# LLM_MODEL=qwen2.5:7b
# LLM_VISION_MODEL=gemma3:4b
```

### 3. 실행하기

**Windows 원클릭 실행:**
루트 디렉토리에서 `start.bat`을 실행하면 백엔드(Port `8000`)와 프론트엔드(Port `4000`)가 동시에 시작되고 브라우저가 열립니다.

**수동 실행:**
```powershell
# 터미널 1: 백엔드 (Port 8000)
cd backend
python -m uvicorn main:app --reload --port 8000

# 터미널 2: 프론트엔드 (Port 4000)
cd frontend
npm run dev
```

실행 후 브라우저에서 `http://localhost:4000`으로 접속합니다.

---

## API 엔드포인트

| Method | Endpoint | 설명 |
| :--- | :--- | :--- |
| `GET` | `/api/llm-status` | 현재 설정된 LLM 제공자(OpenAI / Ollama) 및 모델 상태 확인 |
| `POST` | `/api/parse-blueprint` | 평면도 이미지에서 방 다각형 좌표 및 문·창문 부착물 추출 |
| `POST` | `/api/parse-requirements` | 자연어 방 용도 및 가구 요구사항을 구조화된 가구 스펙 JSON으로 변환 |
| `POST` | `/api/optimize-layout` | 다각형 방, 부착물, 가구 스펙을 기반으로 최적 배치안 최대 3개 반환 |

---

## 아키텍처 문서

자세한 시스템 구조와 처리 흐름은 [docs/system_architecture.md](docs/system_architecture.md)에서 확인할 수 있습니다.
