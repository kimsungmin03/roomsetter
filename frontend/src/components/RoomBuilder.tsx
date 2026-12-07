import React, { useEffect, useState, useRef } from "react";
import {
    Stage,
    Layer,
    Line,
    Circle,
    Text,
    Group,
    Arc,
    Rect,
    Image as KonvaImage,
    Transformer,
} from "react-konva";
import Konva from "konva";
import {
    FixtureType,
    ImageBoundsCm,
    InteriorWall,
    LayoutCandidate,
    ParsedBlueprintResponse,
    PlacedFurniture,
    Point2D,
    SubRoom,
    WallFixture,
} from "../types/room";
import { BlueprintUploadModal } from "./BlueprintUploadModal";

interface RoomBuilderProps {
    polygon: Point2D[];
    setPolygon: React.Dispatch<React.SetStateAction<Point2D[]>>;
    isClosed: boolean;
    setIsClosed: React.Dispatch<React.SetStateAction<boolean>>;
    fixtures: WallFixture[];
    setFixtures: React.Dispatch<React.SetStateAction<WallFixture[]>>;
    interiorWalls: InteriorWall[];
    setInteriorWalls: React.Dispatch<React.SetStateAction<InteriorWall[]>>;
    subRooms: SubRoom[];
    setSubRooms: React.Dispatch<React.SetStateAction<SubRoom[]>>;
    layouts: LayoutCandidate[];
    setLayouts: React.Dispatch<React.SetStateAction<LayoutCandidate[]>>;
    activeLayoutIdx: number;
    setActiveLayoutIdx: React.Dispatch<React.SetStateAction<number>>;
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
const MIN_SCALE = 0.01;
const MAX_SCALE = 3.0;

// 좌클릭(0)만 객체 드래그를 허용하고, 휠클릭(1)은 시점 이동(패닝) 전용으로 사용
Konva.dragButtons = [0];

const FURNITURE_PALETTE = [
    "#3b82f6",
    "#10b981",
    "#8b5cf6",
    "#f59e0b",
    "#ec4899",
    "#06b6d4",
];

const FURNITURE_SPRITE_KEYS = [
    "bed",
    "desk",
    "hanger",
    "sofa",
    "table",
    "bookshelf",
    "fridge",
    "rug",
] as const;

function resolveFurnitureSpriteKey(id: string, name: string): string | null {
    const text = `${id} ${name}`.toLowerCase();
    if (text.includes("rug") || text.includes("러그") || text.includes("카펫")) {
        return "rug";
    }
    if (text.includes("bed") || text.includes("침대")) return "bed";
    if (text.includes("desk") || text.includes("책상") || text.includes("모니터")) {
        return "desk";
    }
    if (
        text.includes("hanger") ||
        text.includes("wardrobe") ||
        text.includes("closet") ||
        text.includes("행거") ||
        text.includes("옷장")
    ) {
        return "hanger";
    }
    if (text.includes("sofa") || text.includes("couch") || text.includes("소파")) {
        return "sofa";
    }
    if (text.includes("table") || text.includes("식탁") || text.includes("테이블")) {
        return "table";
    }
    if (
        text.includes("shelf") ||
        text.includes("cabinet") ||
        text.includes("책장") ||
        text.includes("수납") ||
        text.includes("서랍")
    ) {
        return "bookshelf";
    }
    if (
        text.includes("fridge") ||
        text.includes("washer") ||
        text.includes("냉장고") ||
        text.includes("세탁기")
    ) {
        return "fridge";
    }
    return null;
}

function subtractInterval(
    intervals: Array<[number, number]>,
    cutStart: number,
    cutEnd: number
): Array<[number, number]> {
    const next: Array<[number, number]> = [];
    for (const [s, e] of intervals) {
        if (cutEnd <= s || cutStart >= e) {
            next.push([s, e]);
        } else {
            if (cutStart > s) next.push([s, cutStart]);
            if (cutEnd < e) next.push([cutEnd, e]);
        }
    }
    return next;
}

function extractNonOverlappingWallSegments(
    newPoly: Point2D[],
    outerPoly: Point2D[],
    existingWalls: InteriorWall[]
): Array<[Point2D, Point2D]> {
    const existingSegments: Array<[Point2D, Point2D]> = [];
    for (let i = 0; i < outerPoly.length; i++) {
        existingSegments.push([outerPoly[i], outerPoly[(i + 1) % outerPoly.length]]);
    }
    for (const w of existingWalls) {
        for (let i = 0; i < w.points.length - 1; i++) {
            existingSegments.push([w.points[i], w.points[i + 1]]);
        }
    }

    const result: Array<[Point2D, Point2D]> = [];
    for (let i = 0; i < newPoly.length; i++) {
        const A = newPoly[i];
        const B = newPoly[(i + 1) % newPoly.length];
        const lenAB = Math.hypot(B.x - A.x, B.y - A.y);
        if (lenAB < 10) continue;

        const ux = (B.x - A.x) / lenAB;
        const uy = (B.y - A.y) / lenAB;
        let uncovered: Array<[number, number]> = [[0, 1]];

        for (const [C, D] of existingSegments) {
            const distC = Math.abs((C.x - A.x) * uy - (C.y - A.y) * ux);
            const distD = Math.abs((D.x - A.x) * uy - (D.y - A.y) * ux);
            if (distC > 3 || distD > 3) continue;

            const tC = ((C.x - A.x) * ux + (C.y - A.y) * uy) / lenAB;
            const tD = ((D.x - A.x) * ux + (D.y - A.y) * uy) / lenAB;
            const covStart = Math.max(0, Math.min(tC, tD));
            const covEnd = Math.min(1, Math.max(tC, tD));
            if (covEnd - covStart > 1e-4) {
                uncovered = subtractInterval(uncovered, covStart, covEnd);
                if (uncovered.length === 0) break;
            }
        }

        for (const [s, e] of uncovered) {
            if ((e - s) * lenAB >= 10) {
                result.push([
                    {
                        x: Math.round(A.x + (B.x - A.x) * s),
                        y: Math.round(A.y + (B.y - A.y) * s),
                    },
                    {
                        x: Math.round(A.x + (B.x - A.x) * e),
                        y: Math.round(A.y + (B.y - A.y) * e),
                    },
                ]);
            }
        }
    }
    return result;
}

export const RoomBuilder: React.FC<RoomBuilderProps> = ({
    polygon,
    setPolygon,
    isClosed,
    setIsClosed,
    fixtures,
    setFixtures,
    interiorWalls,
    setInteriorWalls,
    subRooms,
    setSubRooms,
    layouts,
    setLayouts,
    activeLayoutIdx,
    setActiveLayoutIdx,
}) => {
    const [orthogonalSnap, setOrthogonalSnap] = useState<boolean>(true);
    const [alignmentSnap, setAlignmentSnap] = useState<boolean>(true);
    const [mousePosCm, setMousePosCm] = useState<Point2D | null>(null);
    const [alignmentGuides, setAlignmentGuides] = useState<AlignmentGuide[]>([]);
    const [selectedTool, setSelectedTool] = useState<
        "select" | FixtureType | "wall" | "room"
    >("select");
    const [draftWallPoints, setDraftWallPoints] = useState<Point2D[]>([]);
    const [draftSubRoomPoints, setDraftSubRoomPoints] = useState<Point2D[]>([]);
    const [selectedWallId, setSelectedWallId] = useState<string | null>(null);
    const [selectedSubRoomId, setSelectedSubRoomId] = useState<string | null>(null);
    const [doorSwing, setDoorSwing] = useState<"inward" | "outward">("inward");
    const [defaultDoorWidthCm, setDefaultDoorWidthCm] = useState<number>(90);
    const [defaultWindowWidthCm, setDefaultWindowWidthCm] = useState<number>(150);
    const [selectedFixtureId, setSelectedFixtureId] = useState<string | null>(null);
    const [draggingFixtureId, setDraggingFixtureId] = useState<string | null>(null);
    const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
    const [showLayoutOverlay, setShowLayoutOverlay] = useState<boolean>(true);
    const [isBlueprintModalOpen, setIsBlueprintModalOpen] = useState<boolean>(false);
    const [blueprintSummary, setBlueprintSummary] = useState<string>("");
    const [blueprintBgImg, setBlueprintBgImg] = useState<HTMLImageElement | null>(null);
    const [blueprintBounds, setBlueprintBounds] = useState<ImageBoundsCm | null>(null);
    const [showBlueprintBg, setShowBlueprintBg] = useState<boolean>(true);
    const [blueprintOpacity, setBlueprintOpacity] = useState<number>(0.35);
    const [isEditingBlueprint, setIsEditingBlueprint] = useState<boolean>(false);
    const [lockBlueprintRatio, setLockBlueprintRatio] = useState<boolean>(true);
    const [blueprintNaturalRatio, setBlueprintNaturalRatio] = useState<number | null>(null);
    const [blueprintWInput, setBlueprintWInput] = useState<string>("");
    const [blueprintHInput, setBlueprintHInput] = useState<string>("");

    const [scale, setScale] = useState<number>(1);
    const [panOffset, setPanOffset] = useState<Point2D>({ x: 0, y: 0 });
    const [isPanning, setIsPanning] = useState<boolean>(false);
    const [sprites, setSprites] = useState<Record<string, HTMLImageElement>>({});
    const panStartRef = useRef<Point2D>({ x: 0, y: 0 });
    const stageRef = useRef<Konva.Stage>(null);
    const blueprintImageRef = useRef<Konva.Image>(null);
    const blueprintTrRef = useRef<Konva.Transformer>(null);

    useEffect(() => {
        if (blueprintBounds) {
            setBlueprintWInput(String(blueprintBounds.width_cm));
            setBlueprintHInput(String(blueprintBounds.height_cm));
        } else {
            setBlueprintWInput("");
            setBlueprintHInput("");
        }
    }, [blueprintBounds?.width_cm, blueprintBounds?.height_cm]);

    useEffect(() => {
        if (
            isEditingBlueprint &&
            showBlueprintBg &&
            blueprintBgImg &&
            blueprintBounds &&
            blueprintImageRef.current &&
            blueprintTrRef.current
        ) {
            blueprintTrRef.current.nodes([blueprintImageRef.current]);
            blueprintTrRef.current.getLayer()?.batchDraw();
        }
    }, [isEditingBlueprint, showBlueprintBg, blueprintBgImg, blueprintBounds, lockBlueprintRatio]);

    useEffect(() => {
        if (blueprintBounds) {
            setBlueprintWInput(String(blueprintBounds.width_cm));
            setBlueprintHInput(String(blueprintBounds.height_cm));
        } else {
            setBlueprintWInput("");
            setBlueprintHInput("");
        }
    }, [blueprintBounds?.width_cm, blueprintBounds?.height_cm]);

    useEffect(() => {
        FURNITURE_SPRITE_KEYS.forEach((key) => {
            const img = new window.Image();
            img.src = `/furniture/${key}.svg`;
            img.onload = () => {
                setSprites((prev) => ({ ...prev, [key]: img }));
            };
        });
    }, []);

    const toWorldCm = (pointer: { x: number; y: number }): Point2D => ({
        x: (pointer.x - panOffset.x) / (PX_PER_CM * scale),
        y: (pointer.y - panOffset.y) / (PX_PER_CM * scale),
    });

    const snapToGrid = (valCm: number): number => {
        return Math.round(valCm / GRID_CM) * GRID_CM;
    };

    const getSnappedWithAlignment = (
        rawXCm: number,
        rawYCm: number,
        excludeIndex: number = -1
    ): { point: Point2D; guides: AlignmentGuide[] } => {
        let xCm = snapToGrid(rawXCm);
        let yCm = snapToGrid(rawYCm);
        const guides: AlignmentGuide[] = [];

        const activeDraftPoints = !isClosed
            ? polygon
            : selectedTool === "wall"
            ? draftWallPoints
            : selectedTool === "room"
            ? draftSubRoomPoints
            : [];

        if (orthogonalSnap && activeDraftPoints.length > 0) {
            const last = activeDraftPoints[activeDraftPoints.length - 1];
            const dx = Math.abs(xCm - last.x);
            const dy = Math.abs(yCm - last.y);
            if (dx >= dy) {
                yCm = last.y;
            } else {
                xCm = last.x;
            }
        }

        const alignPoints: Array<{ pt: Point2D; skip: boolean }> = [
            ...polygon.map((pt, idx) => ({ pt, skip: idx === excludeIndex })),
            ...interiorWalls.flatMap((w) => w.points.map((pt) => ({ pt, skip: false }))),
            ...subRooms.flatMap((r) => r.polygon.map((pt) => ({ pt, skip: false }))),
            ...draftWallPoints.map((pt) => ({ pt, skip: false })),
            ...draftSubRoomPoints.map((pt) => ({ pt, skip: false })),
        ];

        if (alignmentSnap && alignPoints.length > 0) {
            let bestDx = ALIGN_SNAP_THRESHOLD_CM + 1;
            let bestDy = ALIGN_SNAP_THRESHOLD_CM + 1;
            let snappedX = xCm;
            let snappedY = yCm;

            alignPoints.forEach(({ pt, skip }) => {
                if (skip) return;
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

    const handleWheel = (e: Konva.KonvaEventObject<WheelEvent>) => {
        e.evt.preventDefault();
        const stage = stageRef.current;
        const pointer = stage?.getPointerPosition();
        if (!pointer) return;

        const scaleBy = 1.1;
        const oldScale = scale;
        const newScale = Math.max(
            MIN_SCALE,
            Math.min(MAX_SCALE, e.evt.deltaY < 0 ? oldScale * scaleBy : oldScale / scaleBy)
        );

        const mousePointTo = {
            x: (pointer.x - panOffset.x) / oldScale,
            y: (pointer.y - panOffset.y) / oldScale,
        };

        setScale(newScale);
        setPanOffset({
            x: pointer.x - mousePointTo.x * newScale,
            y: pointer.y - mousePointTo.y * newScale,
        });
    };

    const handleZoomStep = (factor: number) => {
        const newScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, scale * factor));
        const center = { x: CANVAS_WIDTH / 2, y: CANVAS_HEIGHT / 2 };
        const centerPointTo = {
            x: (center.x - panOffset.x) / scale,
            y: (center.y - panOffset.y) / scale,
        };
        setScale(newScale);
        setPanOffset({
            x: center.x - centerPointTo.x * newScale,
            y: center.y - centerPointTo.y * newScale,
        });
    };

    const handleZoomReset = () => {
        setScale(1);
        setPanOffset({ x: 0, y: 0 });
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

    const handleFinishSubRoom = () => {
        if (draftSubRoomPoints.length >= 3) {
            const newId = `subroom-${Date.now()}`;
            const nextNum = subRooms.length + 2;
            const autoSegments = extractNonOverlappingWallSegments(
                draftSubRoomPoints,
                polygon,
                interiorWalls
            );
            if (autoSegments.length > 0) {
                const now = Date.now();
                const newWalls: InteriorWall[] = autoSegments.map((pts, idx) => ({
                    id: `wall-${now}-${idx}`,
                    points: pts,
                }));
                setInteriorWalls((prev) => [...prev, ...newWalls]);
            }
            setSubRooms((prev) => [
                ...prev,
                {
                    id: newId,
                    label: `방 ${nextNum}`,
                    polygon: draftSubRoomPoints,
                    exclude_furniture: false,
                },
            ]);
            setSelectedSubRoomId(newId);
            setSelectedWallId(null);
            setSelectedTool("select");
        }
        setDraftSubRoomPoints([]);
        setMousePosCm(null);
        setAlignmentGuides([]);
    };

    const handleStageMouseMove = (e: Konva.KonvaEventObject<MouseEvent>) => {
        if (isPanning) {
            setPanOffset({
                x: e.evt.clientX - panStartRef.current.x,
                y: e.evt.clientY - panStartRef.current.y,
            });
            return;
        }
        const isDrawing =
            !isClosed || selectedTool === "wall" || selectedTool === "room";
        if (!isDrawing || isEditingBlueprint) {
            setMousePosCm(null);
            return;
        }
        const stage = e.target.getStage();
        const pointer = stage?.getPointerPosition();
        if (!pointer) return;

        const worldCm = toWorldCm(pointer);
        const { point, guides } = getSnappedWithAlignment(worldCm.x, worldCm.y);
        setMousePosCm(point);
        setAlignmentGuides(guides);
    };

    const handleStageClick = (e: Konva.KonvaEventObject<MouseEvent>) => {
        if (e.evt.button !== 0) return;
        if (isEditingBlueprint) return;
        if (isClosed) {
            if (selectedTool === "wall") {
                const stage = e.target.getStage();
                const pointer = stage?.getPointerPosition();
                if (!pointer) return;
                const worldCm = toWorldCm(pointer);
                const { point: ptCm } = getSnappedWithAlignment(worldCm.x, worldCm.y);

                if (draftWallPoints.length === 0) {
                    setDraftWallPoints([ptCm]);
                } else {
                    const start = draftWallPoints[0];
                    if (start.x === ptCm.x && start.y === ptCm.y) return;
                    const newId = `wall-${Date.now()}`;
                    setInteriorWalls((prev) => [
                        ...prev,
                        { id: newId, points: [start, ptCm] },
                    ]);
                    setDraftWallPoints([]);
                    setSelectedWallId(newId);
                    setSelectedSubRoomId(null);
                }
                return;
            }
            if (selectedTool === "room") {
                const stage = e.target.getStage();
                const pointer = stage?.getPointerPosition();
                if (!pointer) return;
                const worldCm = toWorldCm(pointer);
                const { point: ptCm } = getSnappedWithAlignment(worldCm.x, worldCm.y);

                if (draftSubRoomPoints.length >= 3) {
                    const first = draftSubRoomPoints[0];
                    const distPx = Math.hypot(
                        (ptCm.x - first.x) * PX_PER_CM * scale,
                        (ptCm.y - first.y) * PX_PER_CM * scale
                    );
                    if (distPx <= 18) {
                        handleFinishSubRoom();
                        return;
                    }
                }

                setDraftSubRoomPoints((prev) => {
                    if (prev.length > 0) {
                        const last = prev[prev.length - 1];
                        if (last.x === ptCm.x && last.y === ptCm.y) return prev;
                    }
                    return [...prev, ptCm];
                });
                return;
            }
            if (e.target === e.target.getStage()) {
                setSelectedFixtureId(null);
                setSelectedItemId(null);
                setSelectedWallId(null);
                setSelectedSubRoomId(null);
            }
            return;
        }
        const stage = e.target.getStage();
        const pointer = stage?.getPointerPosition();
        if (!pointer) return;

        const worldCm = toWorldCm(pointer);
        const { point: ptCm } = getSnappedWithAlignment(worldCm.x, worldCm.y);

        if (polygon.length >= 3) {
            const first = polygon[0];
            const distPx = Math.hypot(
                (ptCm.x - first.x) * PX_PER_CM * scale,
                (ptCm.y - first.y) * PX_PER_CM * scale
            );
            if (distPx <= 18) {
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

    const handleStageDblClick = () => {
        if (!isClosed || isEditingBlueprint) return;
        if (selectedTool === "room" && draftSubRoomPoints.length >= 3) {
            handleFinishSubRoom();
        }
    };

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
        if (
            !isClosed ||
            (selectedTool !== "door" &&
                selectedTool !== "window" &&
                selectedTool !== "outlet")
        )
            return;
        e.cancelBubble = true;

        const stage = e.target.getStage();
        const pointer = stage?.getPointerPosition();
        if (!pointer) return;

        const p1 = polygon[edgeIndex];
        const p2 = polygon[(edgeIndex + 1) % polygon.length];
        const worldCm = toWorldCm(pointer);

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
        let ratio = ((worldCm.x - p1.x) * dx + (worldCm.y - p1.y) * dy) / lenSq;
        ratio = Math.max(halfRatio, Math.min(1 - halfRatio, ratio));

        const newFixture: WallFixture = {
            id: `${selectedTool}_${Date.now()}`,
            type: selectedTool,
            edge_index: edgeIndex,
            offset_ratio: ratio,
            width_cm: widthCm,
            swing_direction: doorSwing,
            hinge_side: "left",
        };
        setFixtures((prev) => [...prev, newFixture]);
        setSelectedFixtureId(newFixture.id);
        setSelectedItemId(null);
    };

    const handleEdgeDblClick = (
        edgeIndex: number,
        e: Konva.KonvaEventObject<MouseEvent>
    ) => {
        if (!isClosed || polygon.length < 3) return;
        e.cancelBubble = true;

        const stage = e.target.getStage();
        const pointer = stage?.getPointerPosition();
        if (!pointer) return;

        const p1 = polygon[edgeIndex];
        const p2 = polygon[(edgeIndex + 1) % polygon.length];
        const dx = p2.x - p1.x;
        const dy = p2.y - p1.y;
        const lenSq = dx * dx + dy * dy;
        if (lenSq <= 0) return;

        const worldCm = toWorldCm(pointer);
        let t = ((worldCm.x - p1.x) * dx + (worldCm.y - p1.y) * dy) / lenSq;
        t = Math.max(0.05, Math.min(0.95, t));

        const newPt: Point2D = {
            x: snapToGrid(p1.x + dx * t),
            y: snapToGrid(p1.y + dy * t),
        };

        // 기존 꼭짓점과 완전히 겹치면 추가하지 않음
        if (
            (newPt.x === p1.x && newPt.y === p1.y) ||
            (newPt.x === p2.x && newPt.y === p2.y)
        ) {
            return;
        }

        const insertAt = edgeIndex + 1;
        setPolygon((prev) => [
            ...prev.slice(0, insertAt),
            newPt,
            ...prev.slice(insertAt),
        ]);

        // 분할된 벽에 맞춰 기존 문/창문/콘센트의 edge_index와 offset_ratio 재매핑
        setFixtures((prev) =>
            prev.map((fix) => {
                if (fix.edge_index < edgeIndex) return fix;
                if (fix.edge_index > edgeIndex) {
                    return { ...fix, edge_index: fix.edge_index + 1 };
                }
                if (fix.offset_ratio <= t) {
                    return {
                        ...fix,
                        offset_ratio: Math.min(
                            0.95,
                            Math.max(0.05, fix.offset_ratio / Math.max(0.05, t))
                        ),
                    };
                }
                return {
                    ...fix,
                    edge_index: edgeIndex + 1,
                    offset_ratio: Math.min(
                        0.95,
                        Math.max(
                            0.05,
                            (fix.offset_ratio - t) / Math.max(0.05, 1 - t)
                        )
                    ),
                };
            })
        );
        setLayouts([]);
    };

    const handleVertexDblClick = (
        vertexIndex: number,
        e: Konva.KonvaEventObject<MouseEvent>
    ) => {
        if (!isClosed || polygon.length <= 3) return;
        e.cancelBubble = true;

        const prevEdge =
            (vertexIndex - 1 + polygon.length) % polygon.length;
        setPolygon((prev) => prev.filter((_, idx) => idx !== vertexIndex));
        setFixtures((prev) =>
            prev
                .filter(
                    (fix) =>
                        fix.edge_index !== vertexIndex &&
                        fix.edge_index !== prevEdge
                )
                .map((fix) => ({
                    ...fix,
                    edge_index:
                        fix.edge_index > vertexIndex
                            ? fix.edge_index - 1
                            : fix.edge_index,
                }))
        );
        setSelectedFixtureId(null);
        setLayouts([]);
    };

    const getFixtureEndpoints = (fix: WallFixture): [Point2D, Point2D] | null => {
        if (fix.wall_id) {
            const wall = interiorWalls.find((w) => w.id === fix.wall_id);
            if (!wall || wall.points.length < 2) return null;
            const p1 = wall.points[fix.edge_index];
            const p2 = wall.points[fix.edge_index + 1];
            return p1 && p2 ? [p1, p2] : null;
        }
        if (polygon.length < 2) return null;
        const p1 = polygon[fix.edge_index];
        const p2 = polygon[(fix.edge_index + 1) % polygon.length];
        return p1 && p2 ? [p1, p2] : null;
    };

    const handleInteriorWallClick = (
        wallId: string,
        segIdx: number,
        p1: Point2D,
        p2: Point2D,
        e: Konva.KonvaEventObject<MouseEvent>
    ) => {
        if (e.evt.button !== 0) return;
        if (selectedTool === "select") {
            e.cancelBubble = true;
            setSelectedWallId(wallId);
            setSelectedSubRoomId(null);
            setSelectedFixtureId(null);
            setSelectedItemId(null);
            return;
        }
        if (
            selectedTool !== "door" &&
            selectedTool !== "window" &&
            selectedTool !== "outlet"
        ) {
            return;
        }
        e.cancelBubble = true;

        const stage = e.target.getStage();
        const pointer = stage?.getPointerPosition();
        if (!pointer) return;

        const worldCm = toWorldCm(pointer);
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
        let ratio = ((worldCm.x - p1.x) * dx + (worldCm.y - p1.y) * dy) / lenSq;
        ratio = Math.max(halfRatio, Math.min(1 - halfRatio, ratio));

        const newFixture: WallFixture = {
            id: `${selectedTool}_${Date.now()}`,
            type: selectedTool,
            edge_index: segIdx,
            offset_ratio: ratio,
            width_cm: widthCm,
            swing_direction: doorSwing,
            hinge_side: "left",
            wall_id: wallId,
        };
        setFixtures((prev) => [...prev, newFixture]);
        setSelectedFixtureId(newFixture.id);
        setSelectedWallId(null);
        setSelectedSubRoomId(null);
        setSelectedItemId(null);
    };

    const handleFixtureDrag = (
        fixture: WallFixture,
        e: Konva.KonvaEventObject<DragEvent>
    ) => {
        e.cancelBubble = true;
        const node = e.target;
        const endpoints = getFixtureEndpoints(fixture);
        if (!endpoints) return;
        const [p1, p2] = endpoints;

        const curXCm = node.x() / PX_PER_CM;
        const curYCm = node.y() / PX_PER_CM;

        const dx = p2.x - p1.x;
        const dy = p2.y - p1.y;
        const lenSq = dx * dx + dy * dy;
        const edgeLenCm = Math.sqrt(lenSq);
        if (edgeLenCm <= 0) return;

        const rawRatio = ((curXCm - p1.x) * dx + (curYCm - p1.y) * dy) / lenSq;
        const halfWidth = fixture.width_cm / 2;
        const minCenterDist = Math.min(edgeLenCm / 2, halfWidth);
        const maxCenterDist = Math.max(edgeLenCm / 2, edgeLenCm - halfWidth);

        const snappedDistFromStart = snapToGrid(rawRatio * edgeLenCm);
        const clampedDist = Math.max(
            minCenterDist,
            Math.min(maxCenterDist, snappedDistFromStart)
        );
        const ratio = clampedDist / edgeLenCm;

        node.position({
            x: (p1.x + dx * ratio) * PX_PER_CM,
            y: (p1.y + dy * ratio) * PX_PER_CM,
        });

        setFixtures((prev) =>
            prev.map((f) =>
                f.id === fixture.id ? { ...f, offset_ratio: ratio } : f
            )
        );
    };

    const handleItemDragMove = (
        item: PlacedFurniture,
        e: Konva.KonvaEventObject<DragEvent>
    ) => {
        e.cancelBubble = true;
        const node = e.target;
        const newTotalXCm = snapToGrid(node.x() / PX_PER_CM);
        const newTotalYCm = snapToGrid(node.y() / PX_PER_CM);

        node.position({
            x: newTotalXCm * PX_PER_CM,
            y: newTotalYCm * PX_PER_CM,
        });

        const dxBody = item.x_cm - item.total_x_cm;
        const dyBody = item.y_cm - item.total_y_cm;

        setLayouts((prev) =>
            prev.map((layout, idx) => {
                if (idx !== activeLayoutIdx) return layout;
                return {
                    ...layout,
                    items: layout.items.map((it) =>
                        it.id === item.id
                            ? {
                                  ...it,
                                  total_x_cm: newTotalXCm,
                                  total_y_cm: newTotalYCm,
                                  x_cm: newTotalXCm + dxBody,
                                  y_cm: newTotalYCm + dyBody,
                              }
                            : it
                    ),
                };
            })
        );
    };

    const handleRotateSelectedItem = () => {
        if (!selectedItemId) return;
        setLayouts((prev) =>
            prev.map((layout, idx) => {
                if (idx !== activeLayoutIdx) return layout;
                return {
                    ...layout,
                    items: layout.items.map((it) => {
                        if (it.id !== selectedItemId) return it;
                        const nextRot = ((it.rotation + 90) % 360) as 0 | 90 | 180 | 270;
                        const cx = it.x_cm + it.width_cm / 2;
                        const cy = it.y_cm + it.depth_cm / 2;

                        const newW = it.depth_cm;
                        const newD = it.width_cm;
                        const newTotalW = it.total_depth_cm;
                        const newTotalD = it.total_width_cm;

                        return {
                            ...it,
                            rotation: nextRot,
                            x_cm: snapToGrid(cx - newW / 2),
                            y_cm: snapToGrid(cy - newD / 2),
                            width_cm: newW,
                            depth_cm: newD,
                            total_x_cm: snapToGrid(cx - newTotalW / 2),
                            total_y_cm: snapToGrid(cy - newTotalD / 2),
                            total_width_cm: newTotalW,
                            total_depth_cm: newTotalD,
                        };
                    }),
                };
            })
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
        setInteriorWalls([]);
        setSubRooms([]);
        setDraftWallPoints([]);
        setDraftSubRoomPoints([]);
        setLayouts([]);
        setAlignmentGuides([]);
        setSelectedFixtureId(null);
        setSelectedItemId(null);
        setSelectedWallId(null);
        setSelectedSubRoomId(null);
        setSelectedTool("select");
        setBlueprintSummary("");
        setBlueprintBgImg(null);
        setBlueprintBounds(null);
        setIsEditingBlueprint(false);
        setBlueprintNaturalRatio(null);
        setScale(1);
        setPanOffset({ x: 0, y: 0 });
    };

    const fitViewToBounds = (bounds: ImageBoundsCm) => {
        const fitScale = Math.min(
            1.4,
            Math.max(
                MIN_SCALE,
                Math.min(
                    (CANVAS_WIDTH - 120) / (Math.max(100, bounds.width_cm) * PX_PER_CM),
                    (CANVAS_HEIGHT - 120) / (Math.max(100, bounds.height_cm) * PX_PER_CM)
                )
            )
        );
        const centerX = (bounds.x_cm + bounds.width_cm / 2) * PX_PER_CM;
        const centerY = (bounds.y_cm + bounds.height_cm / 2) * PX_PER_CM;
        setScale(fitScale);
        setPanOffset({
            x: CANVAS_WIDTH / 2 - centerX * fitScale,
            y: CANVAS_HEIGHT / 2 - centerY * fitScale,
        });
    };

    const handleApplyBlueprint = (
        result: ParsedBlueprintResponse,
        imageDataUrl: string
    ) => {
        setPolygon(result.polygon);
        setIsClosed(true);
        setFixtures(result.fixtures);
        setInteriorWalls([]);
        setSubRooms([]);
        setDraftWallPoints([]);
        setDraftSubRoomPoints([]);
        setLayouts([]);
        setAlignmentGuides([]);
        setSelectedFixtureId(null);
        setSelectedItemId(null);
        setSelectedWallId(null);
        setSelectedSubRoomId(null);
        setSelectedTool("select");
        setBlueprintSummary(result.summary);
        setBlueprintBounds(result.image_bounds_cm || null);
        setShowBlueprintBg(true);
        setIsEditingBlueprint(false);

        const bg = new window.Image();
        bg.onload = () => {
            setBlueprintBgImg(bg);
            setBlueprintNaturalRatio(
                bg.naturalHeight > 0 ? bg.naturalWidth / bg.naturalHeight : null
            );
        };
        bg.src = imageDataUrl;

        // 생성된 방이 캔버스 중앙에 알맞게 보이도록 자동 줌/팬 맞춤
        if (result.polygon.length >= 3) {
            const xs = result.polygon.map((p) => p.x);
            const ys = result.polygon.map((p) => p.y);
            const minX = Math.min(...xs);
            const maxX = Math.max(...xs);
            const minY = Math.min(...ys);
            const maxY = Math.max(...ys);
            const roomW = Math.max(100, maxX - minX);
            const roomH = Math.max(100, maxY - minY);
            const fitScale = Math.min(
                1.4,
                Math.max(
                    MIN_SCALE,
                    Math.min(
                        (CANVAS_WIDTH - 120) / (roomW * PX_PER_CM),
                        (CANVAS_HEIGHT - 120) / (roomH * PX_PER_CM)
                    )
                )
            );
            const centerX = ((minX + maxX) / 2) * PX_PER_CM;
            const centerY = ((minY + maxY) / 2) * PX_PER_CM;
            setScale(fitScale);
            setPanOffset({
                x: CANVAS_WIDTH / 2 - centerX * fitScale,
                y: CANVAS_HEIGHT / 2 - centerY * fitScale,
            });
        }
    };

    const handleApplyUnderlayOnly = (
        imageDataUrl: string,
        naturalWidth: number,
        naturalHeight: number,
        refWidthCm?: number,
        refHeightCm?: number
    ) => {
        const aspect = naturalHeight > 0 ? naturalWidth / naturalHeight : 4 / 3;
        let widthCm: number;
        let heightCm: number;

        if (refWidthCm && refHeightCm) {
            widthCm = refWidthCm;
            heightCm = refHeightCm;
        } else if (refWidthCm) {
            widthCm = refWidthCm;
            heightCm = Math.max(20, Math.round(refWidthCm / aspect));
        } else if (refHeightCm) {
            heightCm = refHeightCm;
            widthCm = Math.max(20, Math.round(refHeightCm * aspect));
        } else if (aspect >= 1) {
            widthCm = 600;
            heightCm = Math.max(20, Math.round(600 / aspect));
        } else {
            heightCm = 450;
            widthCm = Math.max(20, Math.round(450 * aspect));
        }

        let xCm = 0;
        let yCm = 0;
        if (polygon.length >= 3) {
            const xs = polygon.map((p) => p.x);
            const ys = polygon.map((p) => p.y);
            const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
            const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
            xCm = Math.round(cx - widthCm / 2);
            yCm = Math.round(cy - heightCm / 2);
        }

        const nextBounds: ImageBoundsCm = {
            x_cm: xCm,
            y_cm: yCm,
            width_cm: widthCm,
            height_cm: heightCm,
        };

        setBlueprintSummary("");
        setBlueprintBounds(nextBounds);
        setShowBlueprintBg(true);
        setIsEditingBlueprint(false);
        setBlueprintNaturalRatio(aspect);

        const bg = new window.Image();
        bg.onload = () => {
            setBlueprintBgImg(bg);
            if (bg.naturalHeight > 0) {
                setBlueprintNaturalRatio(bg.naturalWidth / bg.naturalHeight);
            }
        };
        bg.src = imageDataUrl;

        if (polygon.length === 0) {
            fitViewToBounds(nextBounds);
        }
    };

    const scaleBlueprint = (factor: number) => {
        setBlueprintBounds((prev) => {
            if (!prev) return prev;
            const nextW = Math.max(20, Math.round(prev.width_cm * factor));
            const nextH = Math.max(20, Math.round(prev.height_cm * factor));
            const cx = prev.x_cm + prev.width_cm / 2;
            const cy = prev.y_cm + prev.height_cm / 2;
            return {
                x_cm: Math.round(cx - nextW / 2),
                y_cm: Math.round(cy - nextH / 2),
                width_cm: nextW,
                height_cm: nextH,
            };
        });
    };

    const updateBlueprintWidth = (newWidthCm: number) => {
        if (!Number.isFinite(newWidthCm) || newWidthCm < 20) return;
        setBlueprintBounds((prev) => {
            if (!prev) return prev;
            const cx = prev.x_cm + prev.width_cm / 2;
            const cy = prev.y_cm + prev.height_cm / 2;
            const ratio =
                prev.height_cm > 0
                    ? prev.width_cm / prev.height_cm
                    : blueprintNaturalRatio || 1;
            const nextW = Math.round(newWidthCm);
            const nextH = lockBlueprintRatio
                ? Math.max(20, Math.round(nextW / ratio))
                : prev.height_cm;
            return {
                x_cm: Math.round(cx - nextW / 2),
                y_cm: Math.round(cy - nextH / 2),
                width_cm: nextW,
                height_cm: nextH,
            };
        });
    };

    const updateBlueprintHeight = (newHeightCm: number) => {
        if (!Number.isFinite(newHeightCm) || newHeightCm < 20) return;
        setBlueprintBounds((prev) => {
            if (!prev) return prev;
            const cx = prev.x_cm + prev.width_cm / 2;
            const cy = prev.y_cm + prev.height_cm / 2;
            const ratio =
                prev.height_cm > 0
                    ? prev.width_cm / prev.height_cm
                    : blueprintNaturalRatio || 1;
            const nextH = Math.round(newHeightCm);
            const nextW = lockBlueprintRatio
                ? Math.max(20, Math.round(nextH * ratio))
                : prev.width_cm;
            return {
                x_cm: Math.round(cx - nextW / 2),
                y_cm: Math.round(cy - nextH / 2),
                width_cm: nextW,
                height_cm: nextH,
            };
        });
    };

    const resetBlueprintAspectRatio = () => {
        if (!blueprintNaturalRatio) return;
        setBlueprintBounds((prev) => {
            if (!prev) return prev;
            const cx = prev.x_cm + prev.width_cm / 2;
            const cy = prev.y_cm + prev.height_cm / 2;
            const nextH = Math.max(20, Math.round(prev.width_cm / blueprintNaturalRatio));
            return {
                x_cm: Math.round(cx - prev.width_cm / 2),
                y_cm: Math.round(cy - nextH / 2),
                width_cm: prev.width_cm,
                height_cm: nextH,
            };
        });
    };

    const handleClearBlueprint = () => {
        setBlueprintSummary("");
        setBlueprintBgImg(null);
        setBlueprintBounds(null);
        setIsEditingBlueprint(false);
        setBlueprintNaturalRatio(null);
    };

    const selectedFixture = fixtures.find((f) => f.id === selectedFixtureId) || null;
    const activeDistanceFixtureId = draggingFixtureId || selectedFixtureId;
    const currentLayout = layouts[activeLayoutIdx] || null;
    const selectedItem =
        currentLayout?.items.find((i) => i.id === selectedItemId) || null;

    // 줌/패닝을 고려한 무한 그리드 라인 생성 (저배율에서도 성능 유지를 위해 간격 자동 조절)
    const gridLines: React.ReactNode[] = [];
    const baseStepPx = GRID_CM * PX_PER_CM;
    let gridStride = 1;
    while (baseStepPx * gridStride * scale < 10) {
        gridStride *= 5;
    }
    const stepPx = baseStepPx * gridStride;
    const startGridX = Math.floor(-panOffset.x / (stepPx * scale)) * stepPx - stepPx * 2;
    const endGridX = startGridX + CANVAS_WIDTH / scale + stepPx * 6;
    const startGridY = Math.floor(-panOffset.y / (stepPx * scale)) * stepPx - stepPx * 2;
    const endGridY = startGridY + CANVAS_HEIGHT / scale + stepPx * 6;

    for (let x = startGridX; x <= endGridX; x += stepPx) {
        const isMajor = Math.round(x / stepPx) % 5 === 0;
        gridLines.push(
            <Line
                key={`gx_${x}`}
                points={[x, startGridY, x, endGridY]}
                stroke={isMajor ? "#cbd5e1" : "#f1f5f9"}
                strokeWidth={1 / scale}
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
                strokeWidth={1 / scale}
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
            <div className="flex flex-wrap items-center gap-2.5 rounded-lg border bg-white p-3 shadow-sm">
                <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                    <input
                        type="checkbox"
                        checked={orthogonalSnap}
                        onChange={(e) => setOrthogonalSnap(e.target.checked)}
                        className="h-4 w-4 rounded border-slate-300"
                    />
                    직교(90°)
                </label>

                <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                    <input
                        type="checkbox"
                        checked={alignmentSnap}
                        onChange={(e) => setAlignmentSnap(e.target.checked)}
                        className="h-4 w-4 rounded border-slate-300"
                    />
                    정렬 스냅
                </label>

                <div className="h-5 w-px bg-slate-200" />

                {/* 줌 컨트롤 */}
                <div className="flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-xs">
                    <button
                        onClick={() => handleZoomStep(1 / 1.2)}
                        className="px-1.5 font-bold text-slate-700 hover:text-blue-600"
                        title="축소"
                    >
                        -
                    </button>
                    <span className="min-w-[42px] text-center font-medium text-slate-700">
                        {Math.round(scale * 100)}%
                    </span>
                    <button
                        onClick={() => handleZoomStep(1.2)}
                        className="px-1.5 font-bold text-slate-700 hover:text-blue-600"
                        title="확대"
                    >
                        +
                    </button>
                    <button
                        onClick={handleZoomReset}
                        className="ml-1 rounded bg-white px-1.5 py-0.5 text-[11px] text-slate-600 shadow-sm hover:bg-slate-100"
                    >
                        100%
                    </button>
                </div>

                <div className="h-5 w-px bg-slate-200" />

                {isClosed ? (
                    <div className="flex flex-wrap items-center gap-2">
                        <button
                            onClick={() => {
                                setSelectedTool("select");
                                setDraftWallPoints([]);
                                setDraftSubRoomPoints([]);
                            }}
                            className={`rounded px-2.5 py-1 text-xs font-medium ${
                                selectedTool === "select"
                                    ? "bg-slate-800 text-white"
                                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                            }`}
                        >
                            선택/이동
                        </button>
                        <button
                            onClick={() => {
                                setSelectedTool("wall");
                                setDraftSubRoomPoints([]);
                                setSelectedWallId(null);
                                setSelectedSubRoomId(null);
                            }}
                            className={`rounded px-2.5 py-1 text-xs font-medium ${
                                selectedTool === "wall"
                                    ? "bg-teal-600 text-white"
                                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                            }`}
                        >
                            내부 벽
                        </button>
                        <button
                            onClick={() => {
                                setSelectedTool("room");
                                setDraftWallPoints([]);
                                setSelectedWallId(null);
                                setSelectedSubRoomId(null);
                            }}
                            className={`rounded px-2.5 py-1 text-xs font-medium ${
                                selectedTool === "room"
                                    ? "bg-emerald-600 text-white"
                                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                            }`}
                        >
                            방/구역 추가
                        </button>
                        {(["door", "window", "outlet"] as FixtureType[]).map((tool) => (
                            <button
                                key={tool}
                                onClick={() => {
                                    setSelectedTool(tool);
                                    setDraftWallPoints([]);
                                    setDraftSubRoomPoints([]);
                                }}
                                className={`rounded px-2.5 py-1 text-xs font-medium ${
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
                        {selectedTool === "wall" && (
                            <div className="flex items-center gap-1.5">
                                <span className="text-[11px] font-medium text-teal-700">
                                    {draftWallPoints.length === 0
                                        ? "시작점을 클릭하세요"
                                        : "끝점을 클릭하면 벽이 완성됩니다"}
                                </span>
                                {draftWallPoints.length > 0 && (
                                    <button
                                        onClick={() => setDraftWallPoints([])}
                                        className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] text-slate-600 hover:bg-slate-100"
                                    >
                                        취소
                                    </button>
                                )}
                            </div>
                        )}
                        {selectedTool === "room" && (
                            <div className="flex items-center gap-1.5">
                                <span className="text-[11px] font-medium text-emerald-700">
                                    {draftSubRoomPoints.length < 3
                                        ? "구분할 방(화장실·침실 등) 꼭짓점을 클릭하세요"
                                        : "첫 점(파란 원) 클릭 또는 [방 닫기]"}
                                </span>
                                {draftSubRoomPoints.length >= 3 && (
                                    <button
                                        onClick={handleFinishSubRoom}
                                        className="rounded bg-emerald-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-emerald-700"
                                    >
                                        방 닫기
                                    </button>
                                )}
                                {draftSubRoomPoints.length > 0 && (
                                    <button
                                        onClick={() => setDraftSubRoomPoints([])}
                                        className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] text-slate-600 hover:bg-slate-100"
                                    >
                                        취소
                                    </button>
                                )}
                            </div>
                        )}
                        {selectedTool === "door" && (
                            <div className="flex items-center gap-1.5">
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
                                    className="w-14 rounded border border-slate-300 px-1.5 py-0.5 text-xs"
                                    title="문 폭(cm)"
                                />
                                <button
                                    onClick={() =>
                                        setDoorSwing((prev) =>
                                            prev === "inward" ? "outward" : "inward"
                                        )
                                    }
                                    className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-xs text-amber-800"
                                >
                                    {doorSwing === "inward" ? "안쪽" : "바깥쪽"}
                                </button>
                            </div>
                        )}
                        {selectedTool === "window" && (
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
                                className="w-14 rounded border border-slate-300 px-1.5 py-0.5 text-xs"
                                title="창문 폭(cm)"
                            />
                        )}
                        <span className="text-[11px] text-slate-500">
                            벽선 더블클릭: 꺾는 점 추가 · 꼭짓점 더블클릭: 점 삭제
                        </span>
                    </div>
                ) : (
                    <span className="text-xs text-slate-500">
                        꼭짓점을 클릭해 벽을 그리고 첫 점(파란 원)을 다시 클릭해 완성하세요.
                    </span>
                )}

                <div className="ml-auto flex items-center gap-2">
                    <button
                        onClick={() => setIsBlueprintModalOpen(true)}
                        className="rounded bg-indigo-600 px-3 py-1 text-xs font-semibold text-white hover:bg-indigo-700"
                    >
                        도면(JPG/PNG) 불러오기
                    </button>
                    <button
                        onClick={handleReset}
                        className="rounded bg-rose-50 px-3 py-1 text-xs font-medium text-rose-600 hover:bg-rose-100"
                    >
                        초기화
                    </button>
                </div>
            </div>

            {(blueprintSummary || (blueprintBgImg && blueprintBounds)) && (
                <div className="flex flex-col gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <span>
                            {blueprintSummary ? (
                                <>
                                    <strong>도면 생성 완료:</strong> {blueprintSummary}{" "}
                                </>
                            ) : (
                                <strong>도면 밑그림: </strong>
                            )}
                            {isEditingBlueprint
                                ? "드래그해 위치를 맞추고 모서리·변 핸들로 크기와 비율을 조절하세요."
                                : "(밑그림 위에 점을 찍어 그리거나 '위치·크기 편집'으로 기준 크기를 맞추세요)"}
                        </span>
                        <div className="flex flex-wrap items-center gap-2">
                            {blueprintBgImg && blueprintBounds && (
                                <>
                                    <button
                                        onClick={() => {
                                            setIsEditingBlueprint((prev) => !prev);
                                            if (!showBlueprintBg) setShowBlueprintBg(true);
                                        }}
                                        className={`rounded border px-2.5 py-0.5 text-[11px] font-semibold transition ${
                                            isEditingBlueprint
                                                ? "border-emerald-700 bg-emerald-700 text-white"
                                                : "border-emerald-300 bg-white text-emerald-800 hover:bg-emerald-100"
                                        }`}
                                    >
                                        {isEditingBlueprint ? "편집 완료 (그리기)" : "위치·크기 편집"}
                                    </button>
                                    <button
                                        onClick={() => {
                                            setShowBlueprintBg((prev) => {
                                                if (prev) setIsEditingBlueprint(false);
                                                return !prev;
                                            });
                                        }}
                                        className="rounded border border-emerald-300 bg-white px-2 py-0.5 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100"
                                    >
                                        {showBlueprintBg ? "밑그림 숨기기" : "밑그림 보이기"}
                                    </button>
                                    {showBlueprintBg && (
                                        <label className="flex items-center gap-1 text-[11px]">
                                            <span>투명도</span>
                                            <input
                                                type="range"
                                                min={0.1}
                                                max={0.9}
                                                step={0.05}
                                                value={blueprintOpacity}
                                                onChange={(e) =>
                                                    setBlueprintOpacity(Number(e.target.value))
                                                }
                                                className="w-16"
                                            />
                                        </label>
                                    )}
                                </>
                            )}
                            <button
                                onClick={handleClearBlueprint}
                                title="밑그림 제거"
                                className="rounded px-1.5 py-0.5 font-bold text-emerald-700 hover:bg-emerald-100 hover:text-emerald-900"
                            >
                                ✕
                            </button>
                        </div>
                    </div>

                    {blueprintBgImg && blueprintBounds && showBlueprintBg && (
                        <div className="flex flex-wrap items-center gap-2 border-t border-emerald-200/80 pt-2 text-[11px]">
                            <span className="font-semibold text-emerald-800">
                                기준 크기(cm):
                            </span>
                            <label className="flex items-center gap-1">
                                <span>가로</span>
                                <input
                                    type="number"
                                    min={20}
                                    max={5000}
                                    step={10}
                                    value={blueprintWInput}
                                    onChange={(e) => {
                                        const val = e.target.value;
                                        setBlueprintWInput(val);
                                        const num = Number(val);
                                        if (num >= 20) updateBlueprintWidth(num);
                                    }}
                                    onBlur={() =>
                                        setBlueprintWInput(String(blueprintBounds.width_cm))
                                    }
                                    className="w-16 rounded border border-emerald-300 bg-white px-1.5 py-0.5 text-[11px] text-slate-800"
                                />
                            </label>
                            <button
                                type="button"
                                onClick={() => setLockBlueprintRatio((prev) => !prev)}
                                title={
                                    lockBlueprintRatio
                                        ? "비율 고정됨 (클릭해 자유 비율로 변경)"
                                        : "비율 자유 (클릭해 비율 고정)"
                                }
                                className={`rounded border px-2 py-0.5 font-medium ${
                                    lockBlueprintRatio
                                        ? "border-emerald-400 bg-emerald-100 text-emerald-900"
                                        : "border-amber-400 bg-amber-50 text-amber-800"
                                }`}
                            >
                                {lockBlueprintRatio ? "🔒 비율 고정" : "🔓 비율 자유"}
                            </button>
                            <label className="flex items-center gap-1">
                                <span>세로</span>
                                <input
                                    type="number"
                                    min={20}
                                    max={5000}
                                    step={10}
                                    value={blueprintHInput}
                                    onChange={(e) => {
                                        const val = e.target.value;
                                        setBlueprintHInput(val);
                                        const num = Number(val);
                                        if (num >= 20) updateBlueprintHeight(num);
                                    }}
                                    onBlur={() =>
                                        setBlueprintHInput(String(blueprintBounds.height_cm))
                                    }
                                    className="w-16 rounded border border-emerald-300 bg-white px-1.5 py-0.5 text-[11px] text-slate-800"
                                />
                            </label>

                            {blueprintNaturalRatio && (
                                <button
                                    type="button"
                                    onClick={resetBlueprintAspectRatio}
                                    className="rounded border border-emerald-300 bg-white px-2 py-0.5 font-medium text-emerald-800 hover:bg-emerald-100"
                                >
                                    원본 비율
                                </button>
                            )}

                            <div className="ml-auto flex items-center gap-1">
                                <span className="font-semibold text-emerald-800">밑그림 배율:</span>
                                <button
                                    type="button"
                                    onClick={() => scaleBlueprint(0.9)}
                                    className="rounded border border-emerald-300 bg-white px-1.5 py-0.5 font-medium text-emerald-800 hover:bg-emerald-100"
                                >
                                    -10%
                                </button>
                                <button
                                    type="button"
                                    onClick={() => scaleBlueprint(0.98)}
                                    className="rounded border border-emerald-300 bg-white px-1.5 py-0.5 font-medium text-emerald-800 hover:bg-emerald-100"
                                >
                                    -2%
                                </button>
                                <button
                                    type="button"
                                    onClick={() => scaleBlueprint(1.02)}
                                    className="rounded border border-emerald-300 bg-white px-1.5 py-0.5 font-medium text-emerald-800 hover:bg-emerald-100"
                                >
                                    +2%
                                </button>
                                <button
                                    type="button"
                                    onClick={() => scaleBlueprint(1.1)}
                                    className="rounded border border-emerald-300 bg-white px-1.5 py-0.5 font-medium text-emerald-800 hover:bg-emerald-100"
                                >
                                    +10%
                                </button>
                            </div>
                        </div>
                    )}
                </div>
            )}

            {/* 추천 배치안 탭 바 (설계창 통합) */}
            {layouts.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50/70 p-2.5">
                    <span className="text-xs font-bold text-indigo-900">
                        AI 추천 배치:
                    </span>
                    {layouts.map((layout, idx) => (
                        <button
                            key={layout.rank}
                            onClick={() => {
                                setActiveLayoutIdx(idx);
                                setShowLayoutOverlay(true);
                                setSelectedItemId(null);
                            }}
                            className={`rounded px-3 py-1 text-xs font-semibold transition ${
                                showLayoutOverlay && idx === activeLayoutIdx
                                    ? "bg-indigo-600 text-white shadow-sm"
                                    : "bg-white text-slate-700 hover:bg-indigo-100"
                            }`}
                        >
                            안 {layout.rank} ({layout.score}점)
                        </button>
                    ))}
                    <button
                        onClick={() => setShowLayoutOverlay((prev) => !prev)}
                        className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-600 hover:bg-slate-100"
                    >
                        {showLayoutOverlay ? "가구 숨기기" : "가구 보이기"}
                    </button>

                    {selectedItem && (
                        <div className="ml-auto flex items-center gap-2">
                            <span className="text-xs font-semibold text-indigo-900">
                                선택: {selectedItem.name}
                            </span>
                            <button
                                onClick={handleRotateSelectedItem}
                                className="rounded bg-indigo-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-indigo-700"
                            >
                                90° 회전
                            </button>
                        </div>
                    )}
                </div>
            )}

            {/* 선택된 문/창문 속성 편집 바 */}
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
                        <>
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
                                안/밖:{" "}
                                {selectedFixture.swing_direction === "inward"
                                    ? "안쪽"
                                    : "바깥쪽"}
                            </button>
                            <button
                                onClick={() =>
                                    handleUpdateSelectedFixture({
                                        hinge_side:
                                            (selectedFixture.hinge_side ?? "left") ===
                                            "left"
                                                ? "right"
                                                : "left",
                                    })
                                }
                                className="rounded border border-amber-300 bg-white px-2 py-0.5 text-amber-800"
                            >
                                좌우 반전 (
                                {(selectedFixture.hinge_side ?? "left") === "left"
                                    ? "좌"
                                    : "우"}
                                )
                            </button>
                        </>
                    )}
                    <button
                        onClick={handleDeleteSelectedFixture}
                        className="ml-auto rounded bg-rose-600 px-2.5 py-0.5 text-white hover:bg-rose-700"
                    >
                        삭제
                    </button>
                </div>
            )}

            {/* 선택된 내부 벽 편집 바 */}
            {selectedWallId &&
                (() => {
                    const wall = interiorWalls.find((w) => w.id === selectedWallId);
                    if (!wall) return null;
                    let totalLen = 0;
                    for (let i = 0; i < wall.points.length - 1; i++) {
                        totalLen += Math.hypot(
                            wall.points[i + 1].x - wall.points[i].x,
                            wall.points[i + 1].y - wall.points[i].y
                        );
                    }
                    return (
                        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-xs">
                            <span className="font-semibold text-teal-900">
                                선택된 내부 벽 (총 {Math.round(totalLen)} cm)
                            </span>
                            <span className="text-teal-700">
                                꼭짓점을 드래그해 위치를 미세 조정할 수 있습니다.
                            </span>
                            <button
                                onClick={() => {
                                    setInteriorWalls((prev) =>
                                        prev.filter((w) => w.id !== selectedWallId)
                                    );
                                    setFixtures((prev) =>
                                        prev.filter((f) => f.wall_id !== selectedWallId)
                                    );
                                    setSelectedWallId(null);
                                }}
                                className="ml-auto rounded bg-rose-600 px-2.5 py-0.5 text-white hover:bg-rose-700"
                            >
                                벽 삭제
                            </button>
                        </div>
                    );
                })()}

            {/* 선택된 방/구역 편집 바 */}
            {selectedSubRoomId &&
                (() => {
                    const room = subRooms.find((r) => r.id === selectedSubRoomId);
                    if (!room) return null;
                    return (
                        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs">
                            <span className="font-semibold text-emerald-900">
                                방/구역 이름:
                            </span>
                            <input
                                type="text"
                                value={room.label}
                                onChange={(e) =>
                                    setSubRooms((prev) =>
                                        prev.map((r) =>
                                            r.id === room.id
                                                ? { ...r, label: e.target.value }
                                                : r
                                        )
                                    )
                                }
                                placeholder="예: 화장실, 침실"
                                className="w-28 rounded border border-emerald-300 bg-white px-2 py-0.5 text-xs text-slate-800"
                            />
                            <div className="flex flex-wrap items-center gap-1">
                                {[
                                    { label: "화장실", exclude: true },
                                    { label: "안방", exclude: false },
                                    { label: "작은방", exclude: false },
                                    { label: "거실", exclude: false },
                                    { label: "주방", exclude: false },
                                    { label: "드레스룸", exclude: true },
                                ].map((preset) => (
                                    <button
                                        key={preset.label}
                                        type="button"
                                        onClick={() =>
                                            setSubRooms((prev) =>
                                                prev.map((r) =>
                                                    r.id === room.id
                                                        ? {
                                                              ...r,
                                                              label: preset.label,
                                                              exclude_furniture: preset.exclude,
                                                          }
                                                        : r
                                                )
                                            )
                                        }
                                        className={`rounded border px-1.5 py-0.5 text-[11px] font-medium ${
                                            room.label === preset.label
                                                ? "border-emerald-600 bg-emerald-600 text-white"
                                                : "border-emerald-300 bg-white text-emerald-800 hover:bg-emerald-100"
                                        }`}
                                    >
                                        {preset.label}
                                    </button>
                                ))}
                            </div>
                            <label className="flex items-center gap-1 text-[11px] font-medium text-emerald-900">
                                <input
                                    type="checkbox"
                                    checked={Boolean(room.exclude_furniture)}
                                    onChange={(e) =>
                                        setSubRooms((prev) =>
                                            prev.map((r) =>
                                                r.id === room.id
                                                    ? {
                                                          ...r,
                                                          exclude_furniture: e.target.checked,
                                                      }
                                                    : r
                                            )
                                        )
                                    }
                                />
                                AI 가구 배치 제외 (화장실 등)
                            </label>
                            <button
                                onClick={() => {
                                    setSubRooms((prev) =>
                                        prev.filter((r) => r.id !== selectedSubRoomId)
                                    );
                                    setSelectedSubRoomId(null);
                                }}
                                className="ml-auto rounded bg-rose-600 px-2.5 py-0.5 text-white hover:bg-rose-700"
                            >
                                구역 삭제
                            </button>
                        </div>
                    );
                })()}

            {/* Konva 통합 캔버스 */}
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
                    onWheel={handleWheel}
                    onMouseDown={handleStageMouseDown}
                    onMouseUp={handleStageMouseUp}
                    onMouseLeave={() => setIsPanning(false)}
                    onMouseMove={handleStageMouseMove}
                    onClick={handleStageClick}
                    onDblClick={handleStageDblClick}
                >
                    <Layer
                        x={panOffset.x}
                        y={panOffset.y}
                        scaleX={scale}
                        scaleY={scale}
                    >
                        {gridLines}
                        {showBlueprintBg && blueprintBgImg && blueprintBounds && (
                            <>
                                <KonvaImage
                                    ref={blueprintImageRef}
                                    image={blueprintBgImg}
                                    x={blueprintBounds.x_cm * PX_PER_CM}
                                    y={blueprintBounds.y_cm * PX_PER_CM}
                                    width={blueprintBounds.width_cm * PX_PER_CM}
                                    height={blueprintBounds.height_cm * PX_PER_CM}
                                    opacity={blueprintOpacity}
                                    draggable={isEditingBlueprint}
                                    listening={isEditingBlueprint}
                                    onDragEnd={(e) => {
                                        const node = e.target;
                                        setBlueprintBounds((prev) =>
                                            prev
                                                ? {
                                                      ...prev,
                                                      x_cm: Math.round(node.x() / PX_PER_CM),
                                                      y_cm: Math.round(node.y() / PX_PER_CM),
                                                  }
                                                : prev
                                        );
                                    }}
                                    onTransformEnd={() => {
                                        const node = blueprintImageRef.current;
                                        if (!node) return;
                                        const scaleX = node.scaleX();
                                        const scaleY = node.scaleY();
                                        node.scaleX(1);
                                        node.scaleY(1);
                                        const nextW = Math.max(
                                            20,
                                            Math.round((node.width() * scaleX) / PX_PER_CM)
                                        );
                                        const nextH = Math.max(
                                            20,
                                            Math.round((node.height() * scaleY) / PX_PER_CM)
                                        );
                                        setBlueprintBounds({
                                            x_cm: Math.round(node.x() / PX_PER_CM),
                                            y_cm: Math.round(node.y() / PX_PER_CM),
                                            width_cm: nextW,
                                            height_cm: nextH,
                                        });
                                    }}
                                />
                                {isEditingBlueprint && (
                                    <Transformer
                                        ref={blueprintTrRef}
                                        rotateEnabled={false}
                                        keepRatio={lockBlueprintRatio}
                                        enabledAnchors={
                                            lockBlueprintRatio
                                                ? [
                                                      "top-left",
                                                      "top-right",
                                                      "bottom-left",
                                                      "bottom-right",
                                                  ]
                                                : [
                                                      "top-left",
                                                      "top-center",
                                                      "top-right",
                                                      "middle-left",
                                                      "middle-right",
                                                      "bottom-left",
                                                      "bottom-center",
                                                      "bottom-right",
                                                  ]
                                        }
                                        boundBoxFunc={(oldBox, newBox) => {
                                            if (
                                                newBox.width < 20 * PX_PER_CM ||
                                                newBox.height < 20 * PX_PER_CM
                                            ) {
                                                return oldBox;
                                            }
                                            return newBox;
                                        }}
                                    />
                                )}
                            </>
                        )}
                    </Layer>

                    <Layer
                        x={panOffset.x}
                        y={panOffset.y}
                        scaleX={scale}
                        scaleY={scale}
                        listening={!isEditingBlueprint}
                    >
                        {isClosed && polygon.length >= 3 && (
                            <Line
                                points={polygon.flatMap((p) => [
                                    p.x * PX_PER_CM,
                                    p.y * PX_PER_CM,
                                ])}
                                closed
                                fill="rgba(59, 130, 246, 0.06)"
                                listening={false}
                            />
                        )}

                        {/* 추가 방/구역(화장실, 투룸 방 구분 등) 렌더링 */}
                        {subRooms.map((room) => {
                            if (room.polygon.length < 3) return null;
                            const isSelected = room.id === selectedSubRoomId;
                            const cx =
                                room.polygon.reduce((s, p) => s + p.x, 0) /
                                room.polygon.length;
                            const cy =
                                room.polygon.reduce((s, p) => s + p.y, 0) /
                                room.polygon.length;
                            let areaCm2 = 0;
                            for (let i = 0; i < room.polygon.length; i++) {
                                const p1 = room.polygon[i];
                                const p2 = room.polygon[(i + 1) % room.polygon.length];
                                areaCm2 += p1.x * p2.y - p2.x * p1.y;
                            }
                            const areaM2 = Math.abs(areaCm2) / 20000;

                            return (
                                <Group key={room.id}>
                                    <Line
                                        points={room.polygon.flatMap((p) => [
                                            p.x * PX_PER_CM,
                                            p.y * PX_PER_CM,
                                        ])}
                                        closed
                                        fill={
                                            room.exclude_furniture
                                                ? "rgba(100, 116, 139, 0.16)"
                                                : "rgba(16, 185, 129, 0.09)"
                                        }
                                        stroke={isSelected ? "#2563eb" : "#64748b"}
                                        strokeWidth={isSelected ? 3 : 1.5}
                                        dash={[4, 4]}
                                        onClick={(e) => {
                                            if (selectedTool !== "select") return;
                                            e.cancelBubble = true;
                                            setSelectedSubRoomId(room.id);
                                            setSelectedWallId(null);
                                            setSelectedFixtureId(null);
                                            setSelectedItemId(null);
                                        }}
                                    />
                                    {/* 방 구역 치수 표시 */}
                                    {room.polygon.map((p1, idx) => {
                                        const p2 =
                                            room.polygon[(idx + 1) % room.polygon.length];
                                        const lenCm = Math.round(
                                            Math.hypot(p2.x - p1.x, p2.y - p1.y)
                                        );
                                        const mx = ((p1.x + p2.x) / 2) * PX_PER_CM;
                                        const my = ((p1.y + p2.y) / 2) * PX_PER_CM;
                                        return (
                                            <Text
                                                key={`${room.id}_len_${idx}`}
                                                x={mx - 22}
                                                y={my - 8}
                                                width={44}
                                                align="center"
                                                text={`${lenCm}`}
                                                fontSize={10}
                                                fill="#475569"
                                                listening={false}
                                            />
                                        );
                                    })}
                                    {/* 방 이름 및 면적 라벨 */}
                                    <Text
                                        x={cx * PX_PER_CM - 55}
                                        y={cy * PX_PER_CM - 14}
                                        width={110}
                                        align="center"
                                        text={`${room.label || "구역"}\n${areaM2.toFixed(1)}m²${
                                            room.exclude_furniture ? " (제외)" : ""
                                        }`}
                                        fontSize={12}
                                        fontStyle="bold"
                                        fill={
                                            room.exclude_furniture
                                                ? "#475569"
                                                : "#065f46"
                                        }
                                        listening={false}
                                    />
                                    {/* 선택 시 꼭짓점 드래그 핸들 */}
                                    {isSelected &&
                                        selectedTool === "select" &&
                                        room.polygon.map((pt, vIdx) => (
                                            <Circle
                                                key={`${room.id}_v_${vIdx}`}
                                                x={pt.x * PX_PER_CM}
                                                y={pt.y * PX_PER_CM}
                                                radius={6}
                                                fill="#10b981"
                                                stroke="#ffffff"
                                                strokeWidth={2}
                                                draggable={!isPanning}
                                                onDragMove={(e) => {
                                                    const rawX = e.target.x() / PX_PER_CM;
                                                    const rawY = e.target.y() / PX_PER_CM;
                                                    const { point } = getSnappedWithAlignment(
                                                        rawX,
                                                        rawY
                                                    );
                                                    e.target.position({
                                                        x: point.x * PX_PER_CM,
                                                        y: point.y * PX_PER_CM,
                                                    });
                                                    setSubRooms((prev) =>
                                                        prev.map((r) =>
                                                            r.id === room.id
                                                                ? {
                                                                      ...r,
                                                                      polygon: r.polygon.map(
                                                                          (p, idx) =>
                                                                              idx === vIdx
                                                                                  ? point
                                                                                  : p
                                                                      ),
                                                                  }
                                                                : r
                                                        )
                                                    );
                                                }}
                                            />
                                        ))}
                                </Group>
                            );
                        })}

                        {/* 내부 벽(가벽/파티션) 렌더링 */}
                        {interiorWalls.map((wall) => {
                            if (wall.points.length < 2) return null;
                            const isSelected = wall.id === selectedWallId;
                            return (
                                <Group key={wall.id}>
                                    {wall.points.slice(0, -1).map((p1, idx) => {
                                        const p2 = wall.points[idx + 1];
                                        const lenCm = Math.round(
                                            Math.hypot(p2.x - p1.x, p2.y - p1.y)
                                        );
                                        const mx = ((p1.x + p2.x) / 2) * PX_PER_CM;
                                        const my = ((p1.y + p2.y) / 2) * PX_PER_CM;
                                        return (
                                            <Group key={`${wall.id}_seg_${idx}`}>
                                                <Line
                                                    points={[
                                                        p1.x * PX_PER_CM,
                                                        p1.y * PX_PER_CM,
                                                        p2.x * PX_PER_CM,
                                                        p2.y * PX_PER_CM,
                                                    ]}
                                                    stroke={isSelected ? "#2563eb" : "#1e293b"}
                                                    strokeWidth={5}
                                                    hitStrokeWidth={16}
                                                    lineCap="round"
                                                    lineJoin="round"
                                                    onClick={(e) =>
                                                        handleInteriorWallClick(
                                                            wall.id,
                                                            idx,
                                                            p1,
                                                            p2,
                                                            e
                                                        )
                                                    }
                                                />
                                                <Text
                                                    x={mx - 25}
                                                    y={my - 14}
                                                    width={50}
                                                    align="center"
                                                    text={`${lenCm}cm`}
                                                    fontSize={11}
                                                    fontStyle="bold"
                                                    fill="#0f766e"
                                                    listening={false}
                                                />
                                            </Group>
                                        );
                                    })}
                                    {isSelected &&
                                        selectedTool === "select" &&
                                        wall.points.map((pt, vIdx) => (
                                            <Circle
                                                key={`${wall.id}_v_${vIdx}`}
                                                x={pt.x * PX_PER_CM}
                                                y={pt.y * PX_PER_CM}
                                                radius={6}
                                                fill="#0d9488"
                                                stroke="#ffffff"
                                                strokeWidth={2}
                                                draggable={!isPanning}
                                                onDragMove={(e) => {
                                                    const rawX = e.target.x() / PX_PER_CM;
                                                    const rawY = e.target.y() / PX_PER_CM;
                                                    const { point } = getSnappedWithAlignment(
                                                        rawX,
                                                        rawY
                                                    );
                                                    e.target.position({
                                                        x: point.x * PX_PER_CM,
                                                        y: point.y * PX_PER_CM,
                                                    });
                                                    setInteriorWalls((prev) =>
                                                        prev.map((w) =>
                                                            w.id === wall.id
                                                                ? {
                                                                      ...w,
                                                                      points: w.points.map(
                                                                          (p, idx) =>
                                                                              idx === vIdx
                                                                                  ? point
                                                                                  : p
                                                                      ),
                                                                  }
                                                                : w
                                                        )
                                                    );
                                                }}
                                            />
                                        ))}
                                </Group>
                            );
                        })}

                        {/* 내부 벽 그리기 미리보기 */}
                        {selectedTool === "wall" && draftWallPoints.length > 0 && (
                            <Group listening={false}>
                                <Line
                                    points={[
                                        ...draftWallPoints.flatMap((p) => [
                                            p.x * PX_PER_CM,
                                            p.y * PX_PER_CM,
                                        ]),
                                        ...(mousePosCm
                                            ? [
                                                  mousePosCm.x * PX_PER_CM,
                                                  mousePosCm.y * PX_PER_CM,
                                              ]
                                            : []),
                                    ]}
                                    stroke="#0d9488"
                                    strokeWidth={4}
                                    dash={[6, 4]}
                                    lineCap="round"
                                />
                                {draftWallPoints.map((pt, idx) => (
                                    <Circle
                                        key={`dw_${idx}`}
                                        x={pt.x * PX_PER_CM}
                                        y={pt.y * PX_PER_CM}
                                        radius={5}
                                        fill="#0d9488"
                                        stroke="#ffffff"
                                        strokeWidth={2}
                                    />
                                ))}
                                {mousePosCm && (() => {
                                    const last =
                                        draftWallPoints[draftWallPoints.length - 1];
                                    const distCm = Math.round(
                                        Math.hypot(
                                            mousePosCm.x - last.x,
                                            mousePosCm.y - last.y
                                        )
                                    );
                                    const mx =
                                        ((last.x + mousePosCm.x) / 2) * PX_PER_CM;
                                    const my =
                                        ((last.y + mousePosCm.y) / 2) * PX_PER_CM;
                                    return (
                                        <Text
                                            x={mx - 25}
                                            y={my - 16}
                                            width={50}
                                            align="center"
                                            text={`${distCm}cm`}
                                            fontSize={12}
                                            fontStyle="bold"
                                            fill="#0f766e"
                                        />
                                    );
                                })()}
                            </Group>
                        )}

                        {/* 추가 방/구역 그리기 미리보기 */}
                        {selectedTool === "room" && draftSubRoomPoints.length > 0 && (
                            <Group listening={false}>
                                <Line
                                    points={[
                                        ...draftSubRoomPoints.flatMap((p) => [
                                            p.x * PX_PER_CM,
                                            p.y * PX_PER_CM,
                                        ]),
                                        ...(mousePosCm
                                            ? [
                                                  mousePosCm.x * PX_PER_CM,
                                                  mousePosCm.y * PX_PER_CM,
                                              ]
                                            : []),
                                    ]}
                                    stroke="#059669"
                                    strokeWidth={3}
                                    dash={[6, 4]}
                                />
                                {draftSubRoomPoints.map((pt, idx) => (
                                    <Circle
                                        key={`dr_${idx}`}
                                        x={pt.x * PX_PER_CM}
                                        y={pt.y * PX_PER_CM}
                                        radius={idx === 0 ? 8 : 5}
                                        fill={idx === 0 ? "#3b82f6" : "#059669"}
                                        stroke="#ffffff"
                                        strokeWidth={2}
                                    />
                                ))}
                                {mousePosCm && (() => {
                                    const last =
                                        draftSubRoomPoints[
                                            draftSubRoomPoints.length - 1
                                        ];
                                    const distCm = Math.round(
                                        Math.hypot(
                                            mousePosCm.x - last.x,
                                            mousePosCm.y - last.y
                                        )
                                    );
                                    const mx =
                                        ((last.x + mousePosCm.x) / 2) * PX_PER_CM;
                                    const my =
                                        ((last.y + mousePosCm.y) / 2) * PX_PER_CM;
                                    return (
                                        <Text
                                            x={mx - 25}
                                            y={my - 16}
                                            width={50}
                                            align="center"
                                            text={`${distCm}cm`}
                                            fontSize={12}
                                            fontStyle="bold"
                                            fill="#047857"
                                        />
                                    );
                                })()}
                            </Group>
                        )}

                        {/* 추천 가구 배치 오버레이 (러그 등 바닥 아이템을 먼저 렌더링 후 일반 가구 렌더링) */}
                        {showLayoutOverlay &&
                            currentLayout &&
                            [...currentLayout.items]
                                .sort((a, b) => {
                                    const aFloor = a.is_floor_item ? 0 : 1;
                                    const bFloor = b.is_floor_item ? 0 : 1;
                                    return aFloor - bFloor;
                                })
                                .map((item, idx) => {
                                const color =
                                    FURNITURE_PALETTE[idx % FURNITURE_PALETTE.length];
                                const isSelected = item.id === selectedItemId;
                                const bodyOffsetX =
                                    (item.x_cm - item.total_x_cm) * PX_PER_CM;
                                const bodyOffsetY =
                                    (item.y_cm - item.total_y_cm) * PX_PER_CM;
                                const bodyW = item.width_cm * PX_PER_CM;
                                const bodyH = item.depth_cm * PX_PER_CM;
                                const spriteKey = resolveFurnitureSpriteKey(
                                    item.id,
                                    item.name
                                );
                                const spriteImg = spriteKey ? sprites[spriteKey] : null;
                                const isQuarterTurn =
                                    item.rotation === 90 || item.rotation === 270;
                                const unrotW = isQuarterTurn ? bodyH : bodyW;
                                const unrotH = isQuarterTurn ? bodyW : bodyH;

                                return (
                                    <Group
                                        key={item.id}
                                        x={item.total_x_cm * PX_PER_CM}
                                        y={item.total_y_cm * PX_PER_CM}
                                        draggable={!isPanning}
                                        onClick={(e) => {
                                            if (e.evt.button !== 0) return;
                                            e.cancelBubble = true;
                                            setSelectedItemId(item.id);
                                            setSelectedFixtureId(null);
                                        }}
                                        onDragStart={(e) => {
                                            if (e.evt && e.evt.button !== 0) {
                                                e.target.stopDrag();
                                                return;
                                            }
                                            e.cancelBubble = true;
                                            setSelectedItemId(item.id);
                                            setSelectedFixtureId(null);
                                        }}
                                        onDragMove={(e) => {
                                            if (isPanning) return;
                                            handleItemDragMove(item, e);
                                        }}
                                    >
                                        {/* 여유 공간 (Clearance Zone) */}
                                        <Rect
                                            x={0}
                                            y={0}
                                            width={item.total_width_cm * PX_PER_CM}
                                            height={item.total_depth_cm * PX_PER_CM}
                                            fill={color}
                                            opacity={0.14}
                                            stroke={isSelected ? "#0f172a" : color}
                                            strokeWidth={isSelected ? 2 : 1.5}
                                            dash={[5, 4]}
                                        />
                                        {/* 가구 본체 (미리 준비된 SVG 이미지 우선 렌더링) */}
                                        {spriteImg ? (
                                            <KonvaImage
                                                image={spriteImg}
                                                x={bodyOffsetX + bodyW / 2}
                                                y={bodyOffsetY + bodyH / 2}
                                                width={unrotW}
                                                height={unrotH}
                                                offsetX={unrotW / 2}
                                                offsetY={unrotH / 2}
                                                rotation={item.rotation}
                                            />
                                        ) : (
                                            <Rect
                                                x={bodyOffsetX}
                                                y={bodyOffsetY}
                                                width={bodyW}
                                                height={bodyH}
                                                fill={color}
                                                opacity={0.82}
                                                stroke={isSelected ? "#fbbf24" : "#0f172a"}
                                                strokeWidth={isSelected ? 3 : 1.5}
                                                cornerRadius={3}
                                            />
                                        )}
                                        {isSelected && (
                                            <Rect
                                                x={bodyOffsetX}
                                                y={bodyOffsetY}
                                                width={bodyW}
                                                height={bodyH}
                                                stroke="#fbbf24"
                                                strokeWidth={3}
                                                listening={false}
                                            />
                                        )}
                                        <Rect
                                            x={bodyOffsetX + 4}
                                            y={bodyOffsetY + bodyH / 2 - 14}
                                            width={Math.max(20, bodyW - 8)}
                                            height={28}
                                            fill="rgba(15, 23, 42, 0.72)"
                                            cornerRadius={4}
                                            listening={false}
                                        />
                                        <Text
                                            x={bodyOffsetX + 4}
                                            y={bodyOffsetY + bodyH / 2 - 11}
                                            width={Math.max(20, bodyW - 8)}
                                            align="center"
                                            text={`${item.name}\n(${item.width_cm}×${item.depth_cm})`}
                                            fontSize={10}
                                            fontStyle="bold"
                                            fill="#ffffff"
                                            listening={false}
                                        />
                                    </Group>
                                );
                            })}

                        {/* 정렬 스냅 가이드라인 */}
                        {alignmentGuides.map((g, idx) =>
                            g.orientation === "vertical" ? (
                                <Line
                                    key={`align_v_${idx}`}
                                    points={[
                                        g.coordCm * PX_PER_CM,
                                        startGridY,
                                        g.coordCm * PX_PER_CM,
                                        endGridY,
                                    ]}
                                    stroke="#a855f7"
                                    strokeWidth={1.5 / scale}
                                    dash={[5, 5]}
                                    listening={false}
                                />
                            ) : (
                                <Line
                                    key={`align_h_${idx}`}
                                    points={[
                                        startGridX,
                                        g.coordCm * PX_PER_CM,
                                        endGridX,
                                        g.coordCm * PX_PER_CM,
                                    ]}
                                    stroke="#a855f7"
                                    strokeWidth={1.5 / scale}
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
                                        onDblClick={(e) =>
                                            handleEdgeDblClick(index, e)
                                        }
                                        onMouseEnter={(e) => {
                                            if (!isClosed) return;
                                            const container = e.target
                                                .getStage()
                                                ?.container();
                                            if (container) {
                                                container.style.cursor =
                                                    selectedTool === "select"
                                                        ? "copy"
                                                        : "crosshair";
                                            }
                                        }}
                                        onMouseLeave={(e) => {
                                            const container = e.target
                                                .getStage()
                                                ?.container();
                                            if (container) {
                                                container.style.cursor = "default";
                                            }
                                        }}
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

                        {/* 벽면 부착물 (문 / 창문 / 콘센트) */}
                        {isClosed &&
                            fixtures.map((fix) => {
                                const endpoints = getFixtureEndpoints(fix);
                                if (!endpoints) return null;
                                const [p1, p2] = endpoints;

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
                                            draggable={!isPanning}
                                            onClick={(e) => {
                                                if (e.evt.button !== 0) return;
                                                e.cancelBubble = true;
                                                setSelectedFixtureId(fix.id);
                                                setSelectedItemId(null);
                                            }}
                                            onDragStart={(e) => {
                                                if (e.evt && e.evt.button !== 0) {
                                                    e.target.stopDrag();
                                                    return;
                                                }
                                                e.cancelBubble = true;
                                                setDraggingFixtureId(fix.id);
                                                setSelectedFixtureId(fix.id);
                                                setSelectedItemId(null);
                                            }}
                                            onDragMove={(e) => {
                                                if (isPanning) return;
                                                handleFixtureDrag(fix, e);
                                            }}
                                            onDragEnd={() => setDraggingFixtureId(null)}
                                        >
                                            {fix.type === "door" && (
                                                <>
                                                    <Arc
                                                        x={
                                                            (fix.hinge_side ?? "left") ===
                                                            "left"
                                                                ? -wPx / 2
                                                                : wPx / 2
                                                        }
                                                        y={0}
                                                        innerRadius={0}
                                                        outerRadius={wPx}
                                                        angle={90}
                                                        rotation={
                                                            (fix.hinge_side ?? "left") ===
                                                            "left"
                                                                ? swingSign > 0
                                                                    ? 0
                                                                    : -90
                                                                : swingSign > 0
                                                                ? 90
                                                                : 180
                                                        }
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

                        {/* 꼭짓점(Vertex) 마커 */}
                        {polygon.map((pt, idx) => (
                            <Circle
                                key={`v_${idx}`}
                                x={pt.x * PX_PER_CM}
                                y={pt.y * PX_PER_CM}
                                radius={idx === 0 && !isClosed ? 8 : 6}
                                fill={idx === 0 && !isClosed ? "#3b82f6" : "#0f172a"}
                                stroke="#ffffff"
                                strokeWidth={2}
                                draggable={isClosed && !isPanning}
                                onDragStart={(e) => {
                                    if (e.evt && e.evt.button !== 0) {
                                        e.target.stopDrag();
                                    }
                                }}
                                onDragMove={(e) => {
                                    if (isPanning) return;
                                    handleVertexDragMove(idx, e);
                                }}
                                onDragEnd={handleVertexDragEnd}
                                onDblClick={(e) => handleVertexDblClick(idx, e)}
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

            <BlueprintUploadModal
                isOpen={isBlueprintModalOpen}
                onClose={() => setIsBlueprintModalOpen(false)}
                onApply={handleApplyBlueprint}
                onApplyUnderlayOnly={handleApplyUnderlayOnly}
            />
        </div>
    );
};
