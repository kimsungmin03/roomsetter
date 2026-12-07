import { useEffect, useMemo, useState } from "react";
import {
    fetchLlmStatus,
    LlmStatus,
    optimizeLayout,
    parseRequirements,
} from "./api/client";
import { FurniturePreview } from "./components/FurniturePreview";
import { RoomBuilder } from "./components/RoomBuilder";
import {
    FurniturePreference,
    FurnitureSpec,
    InteriorWall,
    LayoutCandidate,
    Point2D,
    SubRoom,
    WallFixture,
} from "./types/room";

interface PresetCategory {
    key: string;
    label: string;
    items: Array<Omit<FurnitureSpec, "id"> & { key: string }>;
}

const PRESET_CATEGORIES: PresetCategory[] = [
    {
        key: "bed",
        label: "침대",
        items: [
            {
                key: "single_bed",
                name: "싱글 침대",
                width_cm: 100,
                depth_cm: 200,
                clearance_front_cm: 10,
                clearance_side_cm: 40,
                preferences: ["against_wall", "away_from_door"],
            },
            {
                key: "ss_bed",
                name: "슈퍼싱글 침대",
                width_cm: 110,
                depth_cm: 200,
                clearance_front_cm: 10,
                clearance_side_cm: 40,
                preferences: ["against_wall", "away_from_door"],
            },
            {
                key: "queen_bed",
                name: "퀸 침대",
                width_cm: 150,
                depth_cm: 200,
                clearance_front_cm: 10,
                clearance_side_cm: 40,
                preferences: ["against_wall", "away_from_door"],
            },
            {
                key: "king_bed",
                name: "킹 침대",
                width_cm: 180,
                depth_cm: 200,
                clearance_front_cm: 10,
                clearance_side_cm: 40,
                preferences: ["against_wall", "away_from_door"],
            },
        ],
    },
    {
        key: "desk",
        label: "책상",
        items: [
            {
                key: "compact_desk",
                name: "1인 책상",
                width_cm: 120,
                depth_cm: 60,
                clearance_front_cm: 50,
                clearance_side_cm: 0,
                preferences: ["against_wall", "near_outlet"],
            },
            {
                key: "dual_desk",
                name: "듀얼모니터 책상",
                width_cm: 160,
                depth_cm: 80,
                clearance_front_cm: 50,
                clearance_side_cm: 0,
                preferences: ["against_wall", "near_outlet"],
            },
            {
                key: "wide_desk",
                name: "대형 작업 책상",
                width_cm: 180,
                depth_cm: 80,
                clearance_front_cm: 50,
                clearance_side_cm: 0,
                preferences: ["against_wall", "near_outlet"],
            },
        ],
    },
    {
        key: "storage",
        label: "옷장·수납",
        items: [
            {
                key: "hanger",
                name: "스탠드 행거",
                width_cm: 100,
                depth_cm: 50,
                clearance_front_cm: 40,
                clearance_side_cm: 0,
                preferences: ["against_wall"],
            },
            {
                key: "wardrobe_2",
                name: "2도어 옷장",
                width_cm: 90,
                depth_cm: 60,
                clearance_front_cm: 50,
                clearance_side_cm: 0,
                preferences: ["against_wall"],
            },
            {
                key: "wardrobe_3",
                name: "3도어 옷장",
                width_cm: 140,
                depth_cm: 60,
                clearance_front_cm: 50,
                clearance_side_cm: 0,
                preferences: ["against_wall"],
            },
            {
                key: "bookshelf",
                name: "책장",
                width_cm: 120,
                depth_cm: 40,
                clearance_front_cm: 30,
                clearance_side_cm: 0,
                preferences: ["against_wall"],
            },
            {
                key: "drawer",
                name: "5단 서랍장",
                width_cm: 80,
                depth_cm: 50,
                clearance_front_cm: 40,
                clearance_side_cm: 0,
                preferences: ["against_wall"],
            },
        ],
    },
    {
        key: "living",
        label: "소파·테이블",
        items: [
            {
                key: "sofa_2",
                name: "2인 소파",
                width_cm: 150,
                depth_cm: 80,
                clearance_front_cm: 40,
                clearance_side_cm: 0,
                preferences: ["against_wall"],
            },
            {
                key: "sofa_3",
                name: "3인 소파",
                width_cm: 210,
                depth_cm: 90,
                clearance_front_cm: 40,
                clearance_side_cm: 0,
                preferences: ["against_wall"],
            },
            {
                key: "dining_table",
                name: "식탁/테이블",
                width_cm: 140,
                depth_cm: 80,
                clearance_front_cm: 40,
                clearance_side_cm: 0,
                preferences: ["near_window"],
            },
            {
                key: "side_table",
                name: "협탁",
                width_cm: 50,
                depth_cm: 40,
                clearance_front_cm: 20,
                clearance_side_cm: 0,
                preferences: ["against_wall"],
            },
        ],
    },
    {
        key: "rug",
        label: "러그 (바닥)",
        items: [
            {
                key: "rug_s",
                name: "소형 러그",
                width_cm: 100,
                depth_cm: 150,
                clearance_front_cm: 0,
                clearance_side_cm: 0,
                is_floor_item: true,
                preferences: [],
            },
            {
                key: "rug_m",
                name: "중형 러그",
                width_cm: 150,
                depth_cm: 200,
                clearance_front_cm: 0,
                clearance_side_cm: 0,
                is_floor_item: true,
                preferences: [],
            },
            {
                key: "rug_l",
                name: "대형 러그",
                width_cm: 200,
                depth_cm: 250,
                clearance_front_cm: 0,
                clearance_side_cm: 0,
                is_floor_item: true,
                preferences: [],
            },
        ],
    },
];

const CUSTOM_TYPE_OPTIONS = [
    { value: "bed", label: "침대", isFloor: false },
    { value: "desk", label: "책상", isFloor: false },
    { value: "hanger", label: "옷장/행거", isFloor: false },
    { value: "sofa", label: "소파", isFloor: false },
    { value: "table", label: "테이블/식탁", isFloor: false },
    { value: "bookshelf", label: "책장/수납장", isFloor: false },
    { value: "fridge", label: "냉장고/가전", isFloor: false },
    { value: "rug", label: "러그 (여유공간 배치)", isFloor: true },
    { value: "custom", label: "기타 가구", isFloor: false },
];

export function App() {
    const [polygon, setPolygon] = useState<Point2D[]>([]);
    const [isClosed, setIsClosed] = useState<boolean>(false);
    const [fixtures, setFixtures] = useState<WallFixture[]>([]);
    const [interiorWalls, setInteriorWalls] = useState<InteriorWall[]>([]);
    const [subRooms, setSubRooms] = useState<SubRoom[]>([]);
    const [llmStatus, setLlmStatus] = useState<LlmStatus | null>(null);

    const refreshLlmStatus = () => {
        fetchLlmStatus()
            .then(setLlmStatus)
            .catch(() => setLlmStatus(null));
    };

    useEffect(() => {
        refreshLlmStatus();
    }, []);

    const [prompt, setPrompt] = useState<string>(
        "원룸 작업실인데 듀얼모니터 책상이랑 퀸침대, 행거 넣고 싶어"
    );
    const [roomPurpose, setRoomPurpose] = useState<string>("내 방");
    const [furniture, setFurniture] = useState<FurnitureSpec[]>([]);
    const [selectedIds, setSelectedIds] = useState<string[]>([]);
    const [layouts, setLayouts] = useState<LayoutCandidate[]>([]);
    const [activeLayoutIdx, setActiveLayoutIdx] = useState<number>(0);

    const [activePresetTab, setActivePresetTab] = useState<string>("bed");
    const [isAddModalOpen, setIsAddModalOpen] = useState<boolean>(false);
    const [customType, setCustomType] = useState<string>("bed");
    const [customName, setCustomName] = useState<string>("");
    const [customWidth, setCustomWidth] = useState<number>(120);
    const [customDepth, setCustomDepth] = useState<number>(60);
    const [customClearFront, setCustomClearFront] = useState<number>(40);
    const [customClearSide, setCustomClearSide] = useState<number>(0);
    const [customAgainstWall, setCustomAgainstWall] = useState<boolean>(true);

    const [loadingParse, setLoadingParse] = useState<boolean>(false);
    const [loadingSolve, setLoadingSolve] = useState<boolean>(false);
    const [errorMsg, setErrorMsg] = useState<string>("");

    const roomSizeInfo = useMemo(() => {
        if (!isClosed || polygon.length < 3) {
            return null;
        }
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        let area2 = 0;

        for (let i = 0; i < polygon.length; i++) {
            const p1 = polygon[i];
            const p2 = polygon[(i + 1) % polygon.length];
            minX = Math.min(minX, p1.x);
            maxX = Math.max(maxX, p1.x);
            minY = Math.min(minY, p1.y);
            maxY = Math.max(maxY, p1.y);
            area2 += p1.x * p2.y - p2.x * p1.y;
        }

        const widthCm = Math.round(maxX - minX);
        const heightCm = Math.round(maxY - minY);
        const areaSqm = Math.abs(area2) / 2 / 10000;
        const pyeong = areaSqm / 3.3058;

        return {
            widthCm,
            heightCm,
            areaSqm: areaSqm.toFixed(1),
            pyeong: pyeong.toFixed(1),
            summary: `가로 약 ${widthCm}cm x 세로 약 ${heightCm}cm, 면적 약 ${areaSqm.toFixed(
                1
            )}㎡ (${pyeong.toFixed(1)}평)`,
        };
    }, [isClosed, polygon]);

    const addFurnitureItem = (spec: FurnitureSpec) => {
        setFurniture((prev) => [...prev, spec]);
        setSelectedIds((prev) => [...prev, spec.id]);
    };

    const handleAddPreset = (
        preset: Omit<FurnitureSpec, "id"> & { key: string }
    ) => {
        const uid = `${preset.key}_${Date.now()}_${Math.floor(
            Math.random() * 1000
        )}`;
        addFurnitureItem({
            id: uid,
            name: preset.name,
            width_cm: preset.width_cm,
            depth_cm: preset.depth_cm,
            clearance_front_cm: preset.clearance_front_cm,
            clearance_side_cm: preset.clearance_side_cm,
            is_floor_item: preset.is_floor_item,
            preferences: preset.preferences,
        });
    };

    const handleAddCustom = (e: React.FormEvent) => {
        e.preventDefault();
        const typeMeta = CUSTOM_TYPE_OPTIONS.find((t) => t.value === customType);
        const isFloor = Boolean(typeMeta?.isFloor);
        const displayName =
            customName.trim() || typeMeta?.label.split(" ")[0] || "커스텀 가구";
        const prefs: FurniturePreference[] =
            !isFloor && customAgainstWall ? ["against_wall"] : [];

        const uid = `${customType}_${Date.now()}`;
        addFurnitureItem({
            id: uid,
            name: displayName,
            width_cm: Math.max(20, customWidth),
            depth_cm: Math.max(20, customDepth),
            clearance_front_cm: isFloor ? 0 : Math.max(0, customClearFront),
            clearance_side_cm: isFloor ? 0 : Math.max(0, customClearSide),
            is_floor_item: isFloor,
            preferences: prefs,
        });
        setCustomName("");
    };

    const handleRemoveFurniture = (id: string) => {
        setFurniture((prev) => prev.filter((f) => f.id !== id));
        setSelectedIds((prev) => prev.filter((sid) => sid !== id));
    };

    const handleParse = async () => {
        setErrorMsg("");
        setLoadingParse(true);
        try {
            const res = await parseRequirements(prompt, roomSizeInfo?.summary);
            setRoomPurpose(res.room_purpose);
            setFurniture(res.furniture);
            setSelectedIds(res.furniture.map((f) => f.id));
        } catch (err) {
            setErrorMsg(err instanceof Error ? err.message : "파싱 오류 발생");
        } finally {
            setLoadingParse(false);
        }
    };

    const handleOptimize = async () => {
        if (!isClosed || polygon.length < 3) {
            setErrorMsg("먼저 캔버스에서 닫힌 다각형 방을 완성해 주세요.");
            return;
        }
        const activeFurniture = furniture.filter((f) =>
            selectedIds.includes(f.id)
        );
        if (activeFurniture.length === 0) {
            setErrorMsg("배치할 가구를 최소 1개 이상 체크해 주세요.");
            return;
        }
        setErrorMsg("");
        setLoadingSolve(true);
        try {
            const results = await optimizeLayout(
                polygon,
                fixtures,
                activeFurniture,
                interiorWalls,
                subRooms
            );
            setLayouts(results);
            setActiveLayoutIdx(0);
        } catch (err) {
            setErrorMsg(err instanceof Error ? err.message : "최적화 오류 발생");
        } finally {
            setLoadingSolve(false);
        }
    };

    const currentPresetCategory =
        PRESET_CATEGORIES.find((c) => c.key === activePresetTab) ||
        PRESET_CATEGORIES[0];

    const resolvePresetSprite = (key: string): string | null => {
        if (key.includes("bed")) return "bed";
        if (key.includes("desk")) return "desk";
        if (key.includes("hanger") || key.includes("wardrobe")) return "hanger";
        if (key.includes("bookshelf") || key.includes("drawer")) return "bookshelf";
        if (key.includes("sofa")) return "sofa";
        if (key.includes("table")) return "table";
        if (key.includes("rug")) return "rug";
        return null;
    };

    const customTypeMeta = CUSTOM_TYPE_OPTIONS.find(
        (t) => t.value === customType
    );
    const customPreviewName =
        customName.trim() ||
        customTypeMeta?.label.split(" ")[0] ||
        "커스텀 가구";

    return (
        <div className="mx-auto max-w-7xl p-6">
            <header className="mb-6 flex items-center justify-between">
                <div>
                    <h1 className="text-2xl font-bold text-slate-900">
                        FitSpace AI
                    </h1>
                    <p className="text-sm text-slate-500">
                        다각형 방 설계 · 문/창문 배치 · AI/프리셋 가구 선택 · 최적 배치 통합 에디터
                    </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    {llmStatus && (
                        <button
                            type="button"
                            onClick={refreshLlmStatus}
                            title="클릭하여 LLM 연결 상태 새로고침"
                            className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                                llmStatus.provider === "Ollama"
                                    ? llmStatus.ollama_reachable
                                        ? llmStatus.model_installed
                                            ? "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                                            : "border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100"
                                        : "border-rose-200 bg-rose-50 text-rose-800 hover:bg-rose-100"
                                    : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                            }`}
                        >
                            <span>
                                {llmStatus.provider === "Ollama"
                                    ? llmStatus.ollama_reachable
                                        ? llmStatus.model_installed
                                            ? "●"
                                            : "▲"
                                        : "○"
                                    : "●"}
                            </span>
                            <span>
                                {llmStatus.provider} · {llmStatus.text_model}
                                {llmStatus.provider === "Ollama" &&
                                    !llmStatus.ollama_reachable &&
                                    " (미연결)"}
                                {llmStatus.provider === "Ollama" &&
                                    llmStatus.ollama_reachable &&
                                    !llmStatus.model_installed &&
                                    " (모델 미설치)"}
                            </span>
                        </button>
                    )}
                    {roomSizeInfo && (
                        <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-900">
                            현재 방 크기: {roomSizeInfo.summary}
                        </div>
                    )}
                </div>
            </header>

            {errorMsg && (
                <div className="mb-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
                    {errorMsg}
                </div>
            )}

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                <div className="lg:col-span-8">
                    <h2 className="mb-2 text-lg font-semibold text-slate-800">
                        1. 방 설계 및 배치 통합 캔버스
                    </h2>
                    <RoomBuilder
                        polygon={polygon}
                        setPolygon={setPolygon}
                        isClosed={isClosed}
                        setIsClosed={setIsClosed}
                        fixtures={fixtures}
                        setFixtures={setFixtures}
                        interiorWalls={interiorWalls}
                        setInteriorWalls={setInteriorWalls}
                        subRooms={subRooms}
                        setSubRooms={setSubRooms}
                        layouts={layouts}
                        setLayouts={setLayouts}
                        activeLayoutIdx={activeLayoutIdx}
                        setActiveLayoutIdx={setActiveLayoutIdx}
                    />
                </div>

                {/* 우측 사이드 패널: 자연어 AI 추출 + 선택된 가구 목록 */}
                <div className="flex flex-col gap-4 lg:col-span-4">
                    <div className="rounded-lg border bg-white p-4 shadow-sm">
                        <h2 className="mb-2 text-lg font-semibold text-slate-800">
                            2. 자연어 AI 가구 추출
                        </h2>
                        {!isClosed && (
                            <p className="mb-2 text-xs text-amber-600">
                                팁: 방을 먼저 완성하면 방 크기에 맞춰 가구 치수를 더 정확하게 추출합니다.
                            </p>
                        )}
                        <textarea
                            rows={3}
                            value={prompt}
                            onChange={(e) => setPrompt(e.target.value)}
                            className="w-full rounded border border-slate-300 p-2 text-sm focus:border-blue-500 focus:outline-none"
                            placeholder="예: 원룸 작업실인데 듀얼모니터 책상이랑 퀸침대, 행거 넣고 싶어"
                        />
                        <button
                            onClick={handleParse}
                            disabled={loadingParse}
                            className="mt-2 w-full rounded bg-slate-800 py-2 text-sm font-medium text-white hover:bg-slate-900 disabled:opacity-50"
                        >
                            {loadingParse ? "AI 분석 중..." : "AI 가구 스펙 추출"}
                        </button>
                    </div>

                    <div className="rounded-lg border bg-white p-4 shadow-sm">
                        <div className="mb-2 flex items-center justify-between gap-2">
                            <h3 className="font-semibold text-slate-800">
                                배치할 가구 목록 ({roomPurpose})
                            </h3>
                            <div className="flex items-center gap-2">
                                <button
                                    onClick={() => setIsAddModalOpen(true)}
                                    className="rounded bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
                                >
                                    + 추가
                                </button>
                                {furniture.length > 0 && (
                                    <button
                                        onClick={() =>
                                            setSelectedIds(
                                                selectedIds.length === furniture.length
                                                    ? []
                                                    : furniture.map((f) => f.id)
                                            )
                                        }
                                        className="text-xs font-medium text-blue-600 hover:underline"
                                    >
                                        {selectedIds.length === furniture.length
                                            ? "전체 해제"
                                            : "전체 선택"}
                                    </button>
                                )}
                            </div>
                        </div>

                        {furniture.length === 0 ? (
                            <p className="py-4 text-center text-xs text-slate-400">
                                위에서 AI로 가구를 추출하거나, 아래 프리셋/직접 추가로 가구를 담아주세요.
                            </p>
                        ) : (
                            <ul className="max-h-[420px] space-y-2 overflow-y-auto text-xs text-slate-600">
                                {furniture.map((f) => {
                                    const checked = selectedIds.includes(f.id);
                                    return (
                                        <li
                                            key={f.id}
                                            onClick={() =>
                                                setSelectedIds((prev) =>
                                                    checked
                                                        ? prev.filter((id) => id !== f.id)
                                                        : [...prev, f.id]
                                                )
                                            }
                                            className={`cursor-pointer rounded border p-2 transition ${
                                                checked
                                                    ? "border-blue-200 bg-blue-50/40"
                                                    : "border-slate-100 bg-slate-50 opacity-60"
                                            }`}
                                        >
                                            <div className="flex items-start gap-2">
                                                <input
                                                    type="checkbox"
                                                    checked={checked}
                                                    onChange={() => {}}
                                                    className="mt-0.5 h-4 w-4 rounded border-slate-300"
                                                />
                                                <div className="flex-1">
                                                    <div className="flex items-center justify-between">
                                                        <span className="font-semibold text-slate-800">
                                                            {f.name} ({f.width_cm}×
                                                            {f.depth_cm} cm)
                                                        </span>
                                                        <button
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                handleRemoveFurniture(
                                                                    f.id
                                                                );
                                                            }}
                                                            className="text-[11px] text-rose-500 hover:underline"
                                                        >
                                                            삭제
                                                        </button>
                                                    </div>
                                                    <div>
                                                        {f.is_floor_item
                                                            ? "바닥 아이템 (여유공간/가구 아래 배치 가능)"
                                                            : `여유공간: 앞 ${f.clearance_front_cm}cm / 옆 ${f.clearance_side_cm}cm`}
                                                    </div>
                                                    {f.preferences.length > 0 && (
                                                        <div className="mt-1 text-blue-600">
                                                            {f.preferences.join(", ")}
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                        </li>
                                    );
                                })}
                            </ul>
                        )}

                        <button
                            onClick={handleOptimize}
                            disabled={loadingSolve || selectedIds.length === 0}
                            className="mt-4 w-full rounded bg-blue-600 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                        >
                            {loadingSolve
                                ? "최적 배치 계산 중..."
                                : `선택한 가구(${selectedIds.length}개) 배치안 3가지 생성`}
                        </button>
                    </div>
                </div>
            </div>

            {/* 가구 프리셋 & 직접 추가 팝업 모달 */}
            {isAddModalOpen && (
                <div
                    className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
                    onClick={() => setIsAddModalOpen(false)}
                >
                    <div
                        className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-xl bg-white p-5 shadow-xl"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="mb-4 flex items-center justify-between border-b pb-3">
                            <h2 className="text-base font-bold text-slate-900">
                                가구 프리셋 및 직접 추가
                            </h2>
                            <button
                                onClick={() => setIsAddModalOpen(false)}
                                className="rounded px-2 py-1 text-sm font-bold text-slate-500 hover:bg-slate-100"
                            >
                                ✕
                            </button>
                        </div>

                        {/* 카테고리 세부 탭 */}
                        <div className="mb-3 flex flex-wrap gap-1.5 border-b pb-2">
                            {PRESET_CATEGORIES.map((cat) => (
                                <button
                                    key={cat.key}
                                    onClick={() => setActivePresetTab(cat.key)}
                                    className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                                        activePresetTab === cat.key
                                            ? "bg-slate-800 text-white"
                                            : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                                    }`}
                                >
                                    {cat.label}
                                </button>
                            ))}
                        </div>

                        {/* 세부 프리셋 버튼들 */}
                        <div className="mb-5 grid grid-cols-2 gap-2 sm:grid-cols-3">
                            {currentPresetCategory.items.map((preset) => {
                                const spriteKey = resolvePresetSprite(preset.key);
                                return (
                                    <button
                                        key={preset.key}
                                        onClick={() => handleAddPreset(preset)}
                                        className="flex items-center gap-2.5 rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-left transition hover:border-blue-400 hover:bg-blue-50"
                                    >
                                        {spriteKey && (
                                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded border border-slate-200 bg-white p-1">
                                                <img
                                                    src={`/furniture/${spriteKey}.svg`}
                                                    alt={preset.name}
                                                    className="h-full w-full object-contain"
                                                />
                                            </div>
                                        )}
                                        <div className="flex min-w-0 flex-col items-start">
                                            <span className="truncate text-xs font-bold text-slate-800">
                                                + {preset.name}
                                            </span>
                                            <span className="mt-0.5 text-[11px] text-slate-500">
                                                {preset.width_cm}×{preset.depth_cm} cm
                                            </span>
                                            {preset.is_floor_item && (
                                                <span className="mt-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                                                    여유공간 배치 가능
                                                </span>
                                            )}
                                        </div>
                                    </button>
                                );
                            })}
                        </div>

                        {/* 직접 가구 추가 폼 + 실시간 미리보기 */}
                        <form
                            onSubmit={(e) => {
                                handleAddCustom(e);
                            }}
                            className="rounded-lg border border-slate-200 bg-slate-50 p-3.5"
                        >
                            <div className="mb-2.5 text-xs font-semibold text-slate-700">
                                직접 가구 크기·종류 추가 (실시간 미리보기)
                            </div>
                            <div className="flex flex-col gap-4 md:flex-row md:items-start">
                                <div className="flex-1">
                                    <div className="grid grid-cols-2 gap-2">
                                        <select
                                            value={customType}
                                            onChange={(e) => {
                                                const val = e.target.value;
                                                setCustomType(val);
                                                if (val === "rug") {
                                                    setCustomClearFront(0);
                                                    setCustomClearSide(0);
                                                    setCustomAgainstWall(false);
                                                }
                                            }}
                                            className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                                        >
                                            {CUSTOM_TYPE_OPTIONS.map((opt) => (
                                                <option key={opt.value} value={opt.value}>
                                                    {opt.label}
                                                </option>
                                            ))}
                                        </select>
                                        <input
                                            type="text"
                                            value={customName}
                                            onChange={(e) => setCustomName(e.target.value)}
                                            placeholder="이름 (예: 화장대)"
                                            className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                                        />
                                        <div className="flex items-center gap-1">
                                            <span className="shrink-0 text-[11px] text-slate-500">
                                                가로
                                            </span>
                                            <input
                                                type="number"
                                                min={20}
                                                step={10}
                                                value={customWidth}
                                                onChange={(e) =>
                                                    setCustomWidth(
                                                        Number(e.target.value) || 100
                                                    )
                                                }
                                                className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                                            />
                                        </div>
                                        <div className="flex items-center gap-1">
                                            <span className="shrink-0 text-[11px] text-slate-500">
                                                세로
                                            </span>
                                            <input
                                                type="number"
                                                min={20}
                                                step={10}
                                                value={customDepth}
                                                onChange={(e) =>
                                                    setCustomDepth(
                                                        Number(e.target.value) || 60
                                                    )
                                                }
                                                className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                                            />
                                        </div>
                                        <div className="flex items-center gap-1">
                                            <span className="shrink-0 text-[11px] text-slate-500">
                                                앞여유
                                            </span>
                                            <input
                                                type="number"
                                                min={0}
                                                step={10}
                                                value={customClearFront}
                                                disabled={customType === "rug"}
                                                onChange={(e) =>
                                                    setCustomClearFront(
                                                        Number(e.target.value) || 0
                                                    )
                                                }
                                                className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs disabled:bg-slate-100"
                                            />
                                        </div>
                                        <button
                                            type="submit"
                                            className="rounded bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
                                        >
                                            + 직접 추가
                                        </button>
                                    </div>
                                    {customType !== "rug" && (
                                        <div className="mt-2.5 flex flex-wrap items-center gap-4 text-xs text-slate-600">
                                            <label className="flex items-center gap-1.5">
                                                <input
                                                    type="checkbox"
                                                    checked={customAgainstWall}
                                                    onChange={(e) =>
                                                        setCustomAgainstWall(
                                                            e.target.checked
                                                        )
                                                    }
                                                />
                                                벽에 붙이기(against_wall)
                                            </label>
                                            <div className="flex items-center gap-1">
                                                <span>옆 여유(cm):</span>
                                                <input
                                                    type="number"
                                                    min={0}
                                                    step={10}
                                                    value={customClearSide}
                                                    onChange={(e) =>
                                                        setCustomClearSide(
                                                            Number(e.target.value) || 0
                                                        )
                                                    }
                                                    className="w-16 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-xs"
                                                />
                                            </div>
                                        </div>
                                    )}
                                </div>

                                <div className="shrink-0 self-center md:self-auto">
                                    <FurniturePreview
                                        typeKey={customType}
                                        name={customPreviewName}
                                        widthCm={customWidth}
                                        depthCm={customDepth}
                                        clearanceFrontCm={customClearFront}
                                        clearanceSideCm={customClearSide}
                                        isFloorItem={Boolean(customTypeMeta?.isFloor)}
                                        againstWall={customAgainstWall}
                                    />
                                </div>
                            </div>
                        </form>

                        <div className="mt-4 flex justify-end">
                            <button
                                onClick={() => setIsAddModalOpen(false)}
                                className="rounded-lg bg-slate-800 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-900"
                            >
                                완료 (현재 {furniture.length}개)
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

export default App;
