import { useState } from "react";
import { optimizeLayout, parseRequirements } from "./api/client";
import { LayoutViewer } from "./components/LayoutViewer";
import { RoomBuilder } from "./components/RoomBuilder";
import {
    FurnitureSpec,
    LayoutCandidate,
    Point2D,
    WallFixture,
} from "./types/room";

export function App() {
    const [polygon, setPolygon] = useState<Point2D[]>([]);
    const [isClosed, setIsClosed] = useState<boolean>(false);
    const [fixtures, setFixtures] = useState<WallFixture[]>([]);

    const [prompt, setPrompt] = useState<string>(
        "원룸 작업실인데 듀얼모니터 책상이랑 퀸침대, 행거 넣고 싶어"
    );
    const [roomPurpose, setRoomPurpose] = useState<string>("");
    const [furniture, setFurniture] = useState<FurnitureSpec[]>([]);
    const [layouts, setLayouts] = useState<LayoutCandidate[]>([]);

    const [loadingParse, setLoadingParse] = useState<boolean>(false);
    const [loadingSolve, setLoadingSolve] = useState<boolean>(false);
    const [errorMsg, setErrorMsg] = useState<string>("");

    const handleParse = async () => {
        setErrorMsg("");
        setLoadingParse(true);
        try {
            const res = await parseRequirements(prompt);
            setRoomPurpose(res.room_purpose);
            setFurniture(res.furniture);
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
        if (furniture.length === 0) {
            setErrorMsg("먼저 자연어 요구사항을 분석하여 가구 목록을 생성해 주세요.");
            return;
        }
        setErrorMsg("");
        setLoadingSolve(true);
        try {
            const results = await optimizeLayout(polygon, fixtures, furniture);
            setLayouts(results);
        } catch (err) {
            setErrorMsg(err instanceof Error ? err.message : "최적화 오류 발생");
        } finally {
            setLoadingSolve(false);
        }
    };

    return (
        <div className="mx-auto max-w-7xl p-6">
            <header className="mb-6 flex items-center justify-between">
                <div>
                    <h1 className="text-2xl font-bold text-slate-900">
                        RoomSetter AI
                    </h1>
                    <p className="text-sm text-slate-500">
                        다각형 방 그리기 + OpenAI 요구사항 파싱 + OR-Tools 가구 배치 최적화
                    </p>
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
                        1. 다각형 방 설계 & 벽면 부착물
                    </h2>
                    <RoomBuilder
                        polygon={polygon}
                        setPolygon={setPolygon}
                        isClosed={isClosed}
                        setIsClosed={setIsClosed}
                        fixtures={fixtures}
                        setFixtures={setFixtures}
                    />
                </div>

                <div className="flex flex-col gap-4 lg:col-span-4">
                    <div className="rounded-lg border bg-white p-4 shadow-sm">
                        <h2 className="mb-2 text-lg font-semibold text-slate-800">
                            2. 자연어 가구 요구사항
                        </h2>
                        <textarea
                            rows={4}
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

                    {furniture.length > 0 && (
                        <div className="rounded-lg border bg-white p-4 shadow-sm">
                            <div className="mb-2 flex items-center justify-between">
                                <h3 className="font-semibold text-slate-800">
                                    추출된 가구 ({roomPurpose})
                                </h3>
                            </div>
                            <ul className="space-y-2 text-xs text-slate-600">
                                {furniture.map((f) => (
                                    <li
                                        key={f.id}
                                        className="rounded border border-slate-100 bg-slate-50 p-2"
                                    >
                                        <div className="font-semibold text-slate-800">
                                            {f.name} ({f.width_cm}×{f.depth_cm} cm)
                                        </div>
                                        <div>
                                            여유공간: 앞 {f.clearance_front_cm}cm / 옆{" "}
                                            {f.clearance_side_cm}cm
                                        </div>
                                        {f.preferences.length > 0 && (
                                            <div className="mt-1 text-blue-600">
                                                {f.preferences.join(", ")}
                                            </div>
                                        )}
                                    </li>
                                ))}
                            </ul>

                            <button
                                onClick={handleOptimize}
                                disabled={loadingSolve}
                                className="mt-4 w-full rounded bg-blue-600 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                            >
                                {loadingSolve
                                    ? "최적 배치 계산 중..."
                                    : "최적 배치안 3가지 생성"}
                            </button>
                        </div>
                    )}
                </div>
            </div>

            {layouts.length > 0 && (
                <section className="mt-8">
                    <h2 className="mb-3 text-lg font-semibold text-slate-800">
                        3. AI 추천 배치안 비교
                    </h2>
                    <LayoutViewer
                        polygon={polygon}
                        fixtures={fixtures}
                        layouts={layouts}
                        setLayouts={setLayouts}
                    />
                </section>
            )}
        </div>
    );
}

export default App;
