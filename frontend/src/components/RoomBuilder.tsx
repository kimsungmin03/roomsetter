import React, { useState, useRef } from "react";
import {
    Stage,
    Layer,
    Line,
    Circle,
    Text,
    Group,
    Arc,
    Rect,
} from "react-konva";
import Konva from "konva";
import { FixtureType, Point2D, WallFixture } from "../types/room";

interface RoomBuilderProps {
    polygon: Point2D[];
    setPolygon: React.Dispatch<React.SetStateAction<Point2D[]>>;
    isClosed: boolean;
    setIsClosed: React.Dispatch<React.SetStateAction<boolean>>;
    fixtures: WallFixture[];
    setFixtures: React.Dispatch<React.SetStateAction<WallFixture[]>>;
}

interface AlignmentGuide {
    orientation: "vertical" | "horizontal";
    coordCm: number;
}

const GRID_CM = 10;
const PX_PER_CM = 1.5;
const CANVAS_WIDTH = 900;
const CANVAS_HEIGHT = 600;
const ALIGN_SNAP_THRESHOLD_CM = 15;

export const RoomBuilder: React.FC<RoomBuilderProps> = ({
    polygon,
    setPolygon,
    isClosed,
    setIsClosed,
    fixtures,
    setFixtures,
}) => {
    const [orthogonalSnap, setOrthogonalSnap] = useState<boolean>(true);
    const [alignmentSnap, setAlignmentSnap] = useState<boolean>(true);
    const [mousePosCm, setMousePosCm] = useState<Point2D | null>(null);
    const [alignmentGuides, setAlignmentGuides] = useState<AlignmentGuide[]>([]);
    const [selectedTool, setSelectedTool] = useState<"select" | FixtureType>("select");
    const [doorSwing, setDoorSwing] = useState<"inward" | "outward">("inward");
    const [defaultDoorWidthCm, setDefaultDoorWidthCm] = useState<number>(90);
    const [defaultWindowWidthCm, setDefaultWindowWidthCm] = useState<number>(150);
    const [selectedFixtureId, setSelectedFixtureId] = useState<string | null>(null);
    const [draggingFixtureId, setDraggingFixtureId] = useState<string | null>(null);
    const [panOffset, setPanOffset] = useState<Point2D>({ x: 0, y: 0 });
    const [isPanning, setIsPanning] = useState<boolean>(false);
    const panStartRef = useRef<Point2D>({ x: 0, y: 0 });
    const stageRef = useRef<Konva.Stage>(null);

    const toWorldCm = (pointer: { x: number; y: number }): Point2D => ({
        x: (pointer.x - panOffset.x) / PX_PER_CM,
        y: (pointer.y - panOffset.y) / PX_PER_CM,
    });

    const snapToGrid = (valCm: number): number => {
        return Math.round(valCm / GRID_CM) * GRID_CM;
    };

    /**
     * 10cm 그리드 스냅 + 다른 꼭짓점과의 수직/수평 정렬 스냅을 계산합니다.
     */
    const getSnappedWithAlignment = (
        rawXCm: number,
        rawYCm: number,
        excludeIndex: number = -1
    ): { point: Point2D; guides: AlignmentGuide[] } => {
        let xCm = snapToGrid(rawXCm);
        let yCm = snapToGrid(rawYCm);
        const guides: AlignmentGuide[] = [];

        if (!isClosed && orthogonalSnap && polygon.length > 0) {
            const last = polygon[polygon.length - 1];
            const dx = Math.abs(xCm - last.x);
            const dy = Math.abs(yCm - last.y);
            if (dx >= dy) {
                yCm = last.y;
            } else {
                xCm = last.x;
            }
        }

        if (alignmentSnap && polygon.length > 0) {
            let bestDx = ALIGN_SNAP_THRESHOLD_CM + 1;
            let bestDy = ALIGN_SNAP_THRESHOLD_CM + 1;
            let snappedX = xCm;
            let snappedY = yCm;

            polygon.forEach((pt, idx) => {
                if (idx === excludeIndex) return;
                const dx = Math.abs(rawXCm - pt.x);
                const dy = Math.abs(rawYCm - pt.y);
                if (dx <= ALIGN_SNAP_THRESHOLD_CM && dx < bestDx) {
                    bestDx = dx;
                    snappedX = pt.x;
                }
                if (dy <= ALIGN_SNAP_THRESHOLD_CM && dy < bestDy) {
                    bestDy = dy;
                    snappedY = pt.y;
                }
            });

            if (bestDx <= ALIGN_SNAP_THRESHOLD_CM) {
                xCm = snappedX;
                guides.push({ orientation: "vertical", coordCm: snappedX });
            }
            if (bestDy <= ALIGN_SNAP_THRESHOLD_CM) {
                yCm = snappedY;
                guides.push({ orientation: "horizontal", coordCm: snappedY });
            }
        }

        return { point: { x: xCm, y: yCm }, guides };
    };

    const handleStageMouseDown = (e: Konva.KonvaEventObject<MouseEvent>) => {
        if (e.evt.button === 1) {
            e.evt.preventDefault();
            setIsPanning(true);
            panStartRef.current = {
                x: e.evt.clientX - panOffset.x,
                y: e.evt.clientY - panOffset.y,
            };
        }
    };

    const handleStageMouseUp = (e: Konva.KonvaEventObject<MouseEvent>) => {
        if (e.evt.button === 1) {
            setIsPanning(false);
        }
    };

    const handleStageMouseMove = (e: Konva.KonvaEventObject<MouseEvent>) => {
        if (isPanning) {
            setPanOffset({
                x: e.evt.clientX - panStartRef.current.x,
                y: e.evt.clientY - panStartRef.current.y,
            });
            return;
        }
        if (isClosed) {
            setMousePosCm(null);
            return;
        }
        const stage = e.target.getStage();
        const pointer = stage?.getPointerPosition();
        if (!pointer) return;

        const worldCm = toWorldCm(pointer);
        const { point, guides } = getSnappedWithAlignment(
            worldCm.x,
            worldCm.y
        );
        setMousePosCm(point);
        setAlignmentGuides(guides);
    };

    const handleStageClick = (e: Konva.KonvaEventObject<MouseEvent>) => {
        if (e.evt.button !== 0) return;
        if (isClosed) {
            if (e.target === e.target.getStage()) {
                setSelectedFixtureId(null);
            }
            return;
        }
        const stage = e.target.getStage();
        const pointer = stage?.getPointerPosition();
        if (!pointer) return;

        const worldCm = toWorldCm(pointer);
        const { point: ptCm } = getSnappedWithAlignment(
            worldCm.x,
            worldCm.y
        );

        if (polygon.length >= 3) {
            const first = polygon[0];
            const distPx = Math.hypot(
                (ptCm.x - first.x) * PX_PER_CM,
                (ptCm.y - first.y) * PX_PER_CM
            );
            if (distPx <= 15) {
                setIsClosed(true);
                setMousePosCm(null);
                setAlignmentGuides([]);
                setSelectedTool("door");
                return;
            }
        }

        if (polygon.length > 0) {
            const prev = polygon[polygon.length - 1];
            if (prev.x === ptCm.x && prev.y === ptCm.y) return;
        }

        setPolygon((prev) => [...prev, ptCm]);
    };

    /**
     * 완성된 다각형의 꼭짓점 드래그 이동 처리
     */
    const handleVertexDragMove = (
        vertexIndex: number,
        e: Konva.KonvaEventObject<DragEvent>
    ) => {
        const node = e.target;
        const rawXCm = node.x() / PX_PER_CM;
        const rawYCm = node.y() / PX_PER_CM;

        const { point, guides } = getSnappedWithAlignment(
            rawXCm,
            rawYCm,
            vertexIndex
        );

        node.position({
            x: point.x * PX_PER_CM,
            y: point.y * PX_PER_CM,
        });
        setAlignmentGuides(guides);
        setPolygon((prev) =>
            prev.map((pt, idx) =>
                idx === vertexIndex ? { x: point.x, y: point.y } : pt
            )
        );
    };

    const handleVertexDragEnd = () => {
        setAlignmentGuides([]);
    };

    const handleEdgeClick = (
        edgeIndex: number,
        e: Konva.KonvaEventObject<MouseEvent>
    ) => {
        if (!isClosed || selectedTool === "select") return;
        e.cancelBubble = true;

        const stage = e.target.getStage();
        const pointer = stage?.getPointerPosition();
        if (!pointer) return;

        const p1 = polygon[edgeIndex];
        const p2 = polygon[(edgeIndex + 1) % polygon.length];
        const worldCm = toWorldCm(pointer);
        const clickXCm = worldCm.x;
        const clickYCm = worldCm.y;

        const dx = p2.x - p1.x;
        const dy = p2.y - p1.y;
        const lenSq = dx * dx + dy * dy;
        const edgeLenCm = Math.sqrt(lenSq);
        if (edgeLenCm <= 0) return;

        const widthCm =
            selectedTool === "door"
                ? defaultDoorWidthCm
                : selectedTool === "window"
                ? defaultWindowWidthCm
                : 20;

        const halfRatio = Math.min(0.45, widthCm / 2 / edgeLenCm);
        let ratio = ((clickXCm - p1.x) * dx + (clickYCm - p1.y) * dy) / lenSq;
        ratio = Math.max(halfRatio, Math.min(1 - halfRatio, ratio));

        const newFixture: WallFixture = {
            id: `${selectedTool}_${Date.now()}`,
            type: selectedTool,
            edge_index: edgeIndex,
            offset_ratio: ratio,
            width_cm: widthCm,
            swing_direction: doorSwing,
        };
        setFixtures((prev) => [...prev, newFixture]);
        setSelectedFixtureId(newFixture.id);
    };

    /**
     * 부착물 드래그 시 벽면 선분 위로 이동을 구속하고 10cm 단위 거리로 스냅합니다.
     */
    const handleFixtureDrag = (
        fixture: WallFixture,
        e: Konva.KonvaEventObject<DragEvent>
    ) => {
        e.cancelBubble = true;
        const node = e.target;
        const p1 = polygon[fixture.edge_index];
        const p2 = polygon[(fixture.edge_index + 1) % polygon.length];

        const curXCm = node.x() / PX_PER_CM;
        const curYCm = node.y() / PX_PER_CM;

        const dx = p2.x - p1.x;
        const dy = p2.y - p1.y;
        const lenSq = dx * dx + dy * dy;
        const edgeLenCm = Math.sqrt(lenSq);
        if (edgeLenCm <= 0) return;

        let rawRatio = ((curXCm - p1.x) * dx + (curYCm - p1.y) * dy) / lenSq;
        const halfWidth = fixture.width_cm / 2;
        const minCenterDist = Math.min(edgeLenCm / 2, halfWidth);
        const maxCenterDist = Math.max(edgeLenCm / 2, edgeLenCm - halfWidth);

        // 벽 시작점으로부터의 거리를 10cm 단위로 스냅
        const snappedDistFromStart = snapToGrid(rawRatio * edgeLenCm);
        const clampedDist = Math.max(
            minCenterDist,
            Math.min(maxCenterDist, snappedDistFromStart)
        );
        const ratio = clampedDist / edgeLenCm;

        const projX = (p1.x + dx * ratio) * PX_PER_CM;
        const projY = (p1.y + dy * ratio) * PX_PER_CM;
        node.position({ x: projX, y: projY });

        setFixtures((prev) =>
            prev.map((f) =>
                f.id === fixture.id ? { ...f, offset_ratio: ratio } : f
            )
        );
    };

    const handleUpdateSelectedFixture = (patch: Partial<WallFixture>) => {
        if (!selectedFixtureId) return;
        setFixtures((prev) =>
            prev.map((f) => (f.id === selectedFixtureId ? { ...f, ...patch } : f))
        );
    };

    const handleDeleteSelectedFixture = () => {
        if (!selectedFixtureId) return;
        setFixtures((prev) => prev.filter((f) => f.id !== selectedFixtureId));
        setSelectedFixtureId(null);
    };

    const handleReset = () => {
        setPolygon([]);
        setIsClosed(false);
        setFixtures([]);
        setAlignmentGuides([]);
        setSelectedFixtureId(null);
        setSelectedTool("select");
        setPanOffset({ x: 0, y: 0 });
    };

    const selectedFixture = fixtures.find((f) => f.id === selectedFixtureId) || null;
    const activeDistanceFixtureId = draggingFixtureId || selectedFixtureId;

    const gridLines: React.ReactNode[] = [];
    const stepPx = GRID_CM * PX_PER_CM;
    const startGridX = Math.floor(-panOffset.x / stepPx) * stepPx;
    const endGridX = startGridX + CANVAS_WIDTH + stepPx * 2;
    const startGridY = Math.floor(-panOffset.y / stepPx) * stepPx;
    const endGridY = startGridY + CANVAS_HEIGHT + stepPx * 2;

    for (let x = startGridX; x <= endGridX; x += stepPx) {
        const isMajor = Math.round(x / stepPx) % 5 === 0;
        gridLines.push(
            <Line
                key={`gx_${x}`}
                points={[x, startGridY, x, endGridY]}
                stroke={isMajor ? "#cbd5e1" : "#f1f5f9"}
                strokeWidth={1}
                listening={false}
            />
        );
    }
    for (let y = startGridY; y <= endGridY; y += stepPx) {
        const isMajor = Math.round(y / stepPx) % 5 === 0;
        gridLines.push(
            <Line
                key={`gy_${y}`}
                points={[startGridX, y, endGridX, y]}
                stroke={isMajor ? "#cbd5e1" : "#f1f5f9"}
                strokeWidth={1}
                listening={false}
            />
        );
    }

    const edges: Array<{ p1: Point2D; p2: Point2D; index: number }> = [];
    for (let i = 0; i < polygon.length - 1; i++) {
        edges.push({ p1: polygon[i], p2: polygon[i + 1], index: i });
    }
    if (isClosed && polygon.length >= 3) {
        edges.push({
            p1: polygon[polygon.length - 1],
            p2: polygon[0],
            index: polygon.length - 1,
        });
    }

    const centroid = polygon.reduce(
        (acc, p) => ({
            x: acc.x + p.x / (polygon.length || 1),
            y: acc.y + p.y / (polygon.length || 1),
        }),
        { x: 0, y: 0 }
    );

    return (
        <div className="flex flex-col gap-3">
            {/* 상단 툴바 */}
            <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-white p-3 shadow-sm">
                <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                    <input
                        type="checkbox"
                        checked={orthogonalSnap}
                        onChange={(e) => setOrthogonalSnap(e.target.checked)}
                        className="h-4 w-4 rounded border-slate-300"
                    />
                    직교(90°) 스냅
                </label>

                <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                    <input
                        type="checkbox"
                        checked={alignmentSnap}
                        onChange={(e) => setAlignmentSnap(e.target.checked)}
                        className="h-4 w-4 rounded border-slate-300"
                    />
                    꼭짓점 정렬 스냅
                </label>

                <div className="h-5 w-px bg-slate-200" />

                {isClosed ? (
                    <div className="flex flex-wrap items-center gap-2">
                        <button
                            onClick={() => setSelectedTool("select")}
                            className={`rounded px-2.5 py-1 text-xs font-medium ${
                                selectedTool === "select"
                                    ? "bg-slate-800 text-white"
                                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                            }`}
                        >
                            선택/꼭짓점 이동
                        </button>
                        {(["door", "window", "outlet"] as FixtureType[]).map((tool) => (
                            <button
                                key={tool}
                                onClick={() => setSelectedTool(tool)}
                                className={`rounded px-3 py-1 text-xs font-medium ${
                                    selectedTool === tool
                                        ? "bg-blue-600 text-white"
                                        : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                                }`}
                            >
                                {tool === "door"
                                    ? "출입문"
                                    : tool === "window"
                                    ? "창문"
                                    : "콘센트"}
                            </button>
                        ))}
                        {selectedTool === "door" && (
                            <div className="flex items-center gap-1.5">
                                <label className="text-xs text-slate-600">문 폭(cm):</label>
                                <input
                                    type="number"
                                    min={50}
                                    max={240}
                                    step={10}
                                    value={defaultDoorWidthCm}
                                    onChange={(e) =>
                                        setDefaultDoorWidthCm(
                                            Math.max(50, Number(e.target.value) || 90)
                                        )
                                    }
                                    className="w-16 rounded border border-slate-300 px-1.5 py-0.5 text-xs"
                                />
                                <button
                                    onClick={() =>
                                        setDoorSwing((prev) =>
                                            prev === "inward" ? "outward" : "inward"
                                        )
                                    }
                                    className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-xs text-amber-800"
                                >
                                    열림: {doorSwing === "inward" ? "안쪽" : "바깥쪽"}
                                </button>
                            </div>
                        )}
                        {selectedTool === "window" && (
                            <div className="flex items-center gap-1.5">
                                <label className="text-xs text-slate-600">창문 폭(cm):</label>
                                <input
                                    type="number"
                                    min={40}
                                    max={400}
                                    step={10}
                                    value={defaultWindowWidthCm}
                                    onChange={(e) =>
                                        setDefaultWindowWidthCm(
                                            Math.max(40, Number(e.target.value) || 150)
                                        )
                                    }
                                    className="w-16 rounded border border-slate-300 px-1.5 py-0.5 text-xs"
                                />
                            </div>
                        )}
                    </div>
                ) : (
                    <span className="text-xs text-slate-500">
                        꼭짓점을 클릭해 벽을 그리고 첫 점(파란 원)을 다시 클릭해 방을 완성하세요.
                    </span>
                )}

                <button
                    onClick={handleReset}
                    className="ml-auto rounded bg-rose-50 px-3 py-1 text-xs font-medium text-rose-600 hover:bg-rose-100"
                >
                    초기화
                </button>
            </div>

            {/* 선택된 부착물 속성 편집 바 */}
            {isClosed && selectedFixture && (
                <div className="flex flex-wrap items-center gap-3 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs">
                    <span className="font-semibold text-blue-900">
                        선택됨:{" "}
                        {selectedFixture.type === "door"
                            ? "출입문"
                            : selectedFixture.type === "window"
                            ? "창문"
                            : "콘센트"}
                    </span>
                    {selectedFixture.type !== "outlet" && (
                        <div className="flex items-center gap-1.5">
                            <label className="text-blue-800">크기(폭 cm):</label>
                            <input
                                type="number"
                                min={40}
                                max={400}
                                step={10}
                                value={selectedFixture.width_cm}
                                onChange={(e) =>
                                    handleUpdateSelectedFixture({
                                        width_cm: Math.max(
                                            40,
                                            Number(e.target.value) || 90
                                        ),
                                    })
                                }
                                className="w-20 rounded border border-blue-300 bg-white px-2 py-0.5 text-xs"
                            />
                        </div>
                    )}
                    {selectedFixture.type === "door" && (
                        <button
                            onClick={() =>
                                handleUpdateSelectedFixture({
                                    swing_direction:
                                        selectedFixture.swing_direction === "inward"
                                            ? "outward"
                                            : "inward",
                                })
                            }
                            className="rounded border border-amber-300 bg-white px-2 py-0.5 text-amber-800"
                        >
                            열림 방향:{" "}
                            {selectedFixture.swing_direction === "inward"
                                ? "안쪽"
                                : "바깥쪽"}
                        </button>
                    )}
                    <button
                        onClick={handleDeleteSelectedFixture}
                        className="ml-auto rounded bg-rose-600 px-2.5 py-0.5 text-white hover:bg-rose-700"
                    >
                        삭제
                    </button>
                </div>
            )}

            {/* Konva 캔버스 */}
            <div
                className="overflow-hidden rounded-lg border border-slate-300 bg-white shadow"
                style={{ cursor: isPanning ? "grabbing" : "default" }}
                onMouseDown={(e) => {
                    if (e.button === 1) e.preventDefault();
                }}
            >
                <Stage
                    ref={stageRef}
                    width={CANVAS_WIDTH}
                    height={CANVAS_HEIGHT}
                    onMouseDown={handleStageMouseDown}
                    onMouseUp={handleStageMouseUp}
                    onMouseLeave={() => setIsPanning(false)}
                    onMouseMove={handleStageMouseMove}
                    onClick={handleStageClick}
                >
                    <Layer x={panOffset.x} y={panOffset.y}>
                        {gridLines}
                    </Layer>

                    <Layer x={panOffset.x} y={panOffset.y}>
                        {isClosed && polygon.length >= 3 && (
                            <Line
                                points={polygon.flatMap((p) => [
                                    p.x * PX_PER_CM,
                                    p.y * PX_PER_CM,
                                ])}
                                closed
                                fill="rgba(59, 130, 246, 0.08)"
                                listening={false}
                            />
                        )}

                        {/* 수직/수평 정렬 스냅 가이드라인 */}
                        {alignmentGuides.map((g, idx) =>
                            g.orientation === "vertical" ? (
                                <Line
                                    key={`align_v_${idx}`}
                                    points={[
                                        g.coordCm * PX_PER_CM,
                                        0,
                                        g.coordCm * PX_PER_CM,
                                        CANVAS_HEIGHT,
                                    ]}
                                    stroke="#a855f7"
                                    strokeWidth={1.5}
                                    dash={[5, 5]}
                                    listening={false}
                                />
                            ) : (
                                <Line
                                    key={`align_h_${idx}`}
                                    points={[
                                        0,
                                        g.coordCm * PX_PER_CM,
                                        CANVAS_WIDTH,
                                        g.coordCm * PX_PER_CM,
                                    ]}
                                    stroke="#a855f7"
                                    strokeWidth={1.5}
                                    dash={[5, 5]}
                                    listening={false}
                                />
                            )
                        )}

                        {/* 벽면(Edge) 및 길이 표시 */}
                        {edges.map(({ p1, p2, index }) => {
                            const x1 = p1.x * PX_PER_CM;
                            const y1 = p1.y * PX_PER_CM;
                            const x2 = p2.x * PX_PER_CM;
                            const y2 = p2.y * PX_PER_CM;
                            const lengthCm = Math.round(
                                Math.hypot(p2.x - p1.x, p2.y - p1.y)
                            );
                            const midX = (x1 + x2) / 2;
                            const midY = (y1 + y2) / 2;

                            return (
                                <Group key={`edge_${index}`}>
                                    <Line
                                        points={[x1, y1, x2, y2]}
                                        stroke="#1e293b"
                                        strokeWidth={6}
                                        hitStrokeWidth={18}
                                        onClick={(e) => handleEdgeClick(index, e)}
                                    />
                                    <Text
                                        x={midX - 24}
                                        y={midY - 18}
                                        text={`${lengthCm} cm`}
                                        fontSize={12}
                                        fontStyle="bold"
                                        fill="#0f172a"
                                        listening={false}
                                    />
                                </Group>
                            );
                        })}

                        {/* 그리는 중 미리보기 선분 */}
                        {!isClosed && polygon.length > 0 && mousePosCm && (
                            <Group listening={false}>
                                <Line
                                    points={[
                                        polygon[polygon.length - 1].x * PX_PER_CM,
                                        polygon[polygon.length - 1].y * PX_PER_CM,
                                        mousePosCm.x * PX_PER_CM,
                                        mousePosCm.y * PX_PER_CM,
                                    ]}
                                    stroke="#3b82f6"
                                    strokeWidth={3}
                                    dash={[6, 4]}
                                />
                                <Text
                                    x={
                                        ((polygon[polygon.length - 1].x + mousePosCm.x) / 2) *
                                            PX_PER_CM -
                                        20
                                    }
                                    y={
                                        ((polygon[polygon.length - 1].y + mousePosCm.y) / 2) *
                                            PX_PER_CM -
                                        18
                                    }
                                    text={`${Math.round(
                                        Math.hypot(
                                            mousePosCm.x - polygon[polygon.length - 1].x,
                                            mousePosCm.y - polygon[polygon.length - 1].y
                                        )
                                    )} cm`}
                                    fontSize={12}
                                    fill="#2563eb"
                                />
                            </Group>
                        )}

                        {/* 벽면 부착물 (문 / 창문 / 콘센트) 및 벽 끝과의 거리 표시 */}
                        {isClosed &&
                            fixtures.map((fix) => {
                                const p1 = polygon[fix.edge_index];
                                const p2 = polygon[(fix.edge_index + 1) % polygon.length];
                                if (!p1 || !p2) return null;

                                const edgeLenCm = Math.hypot(p2.x - p1.x, p2.y - p1.y);
                                const fx = (p1.x + (p2.x - p1.x) * fix.offset_ratio) * PX_PER_CM;
                                const fy = (p1.y + (p2.y - p1.y) * fix.offset_ratio) * PX_PER_CM;
                                const angleDeg =
                                    (Math.atan2(p2.y - p1.y, p2.x - p1.x) * 180) / Math.PI;
                                const wPx = fix.width_cm * PX_PER_CM;

                                const midX = (p1.x + p2.x) / 2;
                                const midY = (p1.y + p2.y) / 2;
                                const nx = -(p2.y - p1.y);
                                const ny = p2.x - p1.x;
                                const dotToCenter =
                                    (centroid.x - midX) * nx + (centroid.y - midY) * ny;
                                const inwardSign = dotToCenter >= 0 ? 1 : -1;
                                const swingSign =
                                    fix.swing_direction === "inward"
                                        ? inwardSign
                                        : -inwardSign;

                                const distFromStartCm = Math.max(
                                    0,
                                    Math.round(edgeLenCm * fix.offset_ratio - fix.width_cm / 2)
                                );
                                const distFromEndCm = Math.max(
                                    0,
                                    Math.round(
                                        edgeLenCm * (1 - fix.offset_ratio) - fix.width_cm / 2
                                    )
                                );
                                const isSelected = fix.id === selectedFixtureId;
                                const showDistance = fix.id === activeDistanceFixtureId;

                                return (
                                    <Group key={fix.id}>
                                        <Group
                                            x={fx}
                                            y={fy}
                                            rotation={angleDeg}
                                            draggable
                                            onClick={(e) => {
                                                e.cancelBubble = true;
                                                setSelectedFixtureId(fix.id);
                                            }}
                                            onDragStart={(e) => {
                                                e.cancelBubble = true;
                                                setDraggingFixtureId(fix.id);
                                                setSelectedFixtureId(fix.id);
                                            }}
                                            onDragMove={(e) => handleFixtureDrag(fix, e)}
                                            onDragEnd={() => setDraggingFixtureId(null)}
                                        >
                                            {fix.type === "door" && (
                                                <>
                                                    <Arc
                                                        x={-wPx / 2}
                                                        y={0}
                                                        innerRadius={0}
                                                        outerRadius={wPx}
                                                        angle={90}
                                                        rotation={swingSign > 0 ? 0 : -90}
                                                        fill="rgba(245, 158, 11, 0.2)"
                                                        stroke={isSelected ? "#2563eb" : "#d97706"}
                                                        strokeWidth={isSelected ? 2.5 : 1.5}
                                                        dash={[4, 3]}
                                                    />
                                                    <Rect
                                                        x={-wPx / 2}
                                                        y={-4}
                                                        width={wPx}
                                                        height={8}
                                                        fill={isSelected ? "#2563eb" : "#b45309"}
                                                    />
                                                </>
                                            )}
                                            {fix.type === "window" && (
                                                <Rect
                                                    x={-wPx / 2}
                                                    y={-5}
                                                    width={wPx}
                                                    height={10}
                                                    fill="#38bdf8"
                                                    stroke={isSelected ? "#2563eb" : "#0284c7"}
                                                    strokeWidth={isSelected ? 2.5 : 1.5}
                                                />
                                            )}
                                            {fix.type === "outlet" && (
                                                <Circle
                                                    x={0}
                                                    y={0}
                                                    radius={7}
                                                    fill="#22c55e"
                                                    stroke={isSelected ? "#2563eb" : "#15803d"}
                                                    strokeWidth={2.5}
                                                />
                                            )}
                                        </Group>

                                        {/* 드래그/선택 중 양쪽 벽 꼭짓점과의 거리(cm) 표시 */}
                                        {showDistance && (
                                            <Group listening={false}>
                                                <Rect
                                                    x={fx - 68}
                                                    y={fy - 34}
                                                    width={136}
                                                    height={20}
                                                    fill="#0f172a"
                                                    opacity={0.85}
                                                    cornerRadius={4}
                                                />
                                                <Text
                                                    x={fx - 68}
                                                    y={fy - 30}
                                                    width={136}
                                                    align="center"
                                                    text={`◀ ${distFromStartCm}cm | ${distFromEndCm}cm ▶`}
                                                    fontSize={11}
                                                    fontStyle="bold"
                                                    fill="#ffffff"
                                                />
                                            </Group>
                                        )}
                                    </Group>
                                );
                            })}

                        {/* 꼭짓점(Vertex) 마커 - 완성 후에도 드래그로 이동 가능 */}
                        {polygon.map((pt, idx) => (
                            <Circle
                                key={`v_${idx}`}
                                x={pt.x * PX_PER_CM}
                                y={pt.y * PX_PER_CM}
                                radius={idx === 0 && !isClosed ? 8 : 6}
                                fill={idx === 0 && !isClosed ? "#3b82f6" : "#0f172a"}
                                stroke="#ffffff"
                                strokeWidth={2}
                                draggable={isClosed}
                                onDragMove={(e) => handleVertexDragMove(idx, e)}
                                onDragEnd={handleVertexDragEnd}
                                onMouseEnter={(e) => {
                                    if (!isClosed) return;
                                    const container = e.target.getStage()?.container();
                                    if (container) container.style.cursor = "move";
                                }}
                                onMouseLeave={(e) => {
                                    const container = e.target.getStage()?.container();
                                    if (container) container.style.cursor = "default";
                                }}
                            />
                        ))}
                    </Layer>
                </Stage>
            </div>
        </div>
    );
};
