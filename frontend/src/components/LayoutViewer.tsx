import React, { useRef, useState } from "react";
import { Stage, Layer, Line, Rect, Text, Group, Arc, Circle } from "react-konva";
import Konva from "konva";
import {
    LayoutCandidate,
    PlacedFurniture,
    Point2D,
    WallFixture,
} from "../types/room";

interface LayoutViewerProps {
    polygon: Point2D[];
    fixtures: WallFixture[];
    layouts: LayoutCandidate[];
    setLayouts: React.Dispatch<React.SetStateAction<LayoutCandidate[]>>;
}

const GRID_CM = 10;
const PX_PER_CM = 1.5;
const CANVAS_WIDTH = 900;
const CANVAS_HEIGHT = 600;

const PALETTE = [
    "#3b82f6",
    "#10b981",
    "#8b5cf6",
    "#f59e0b",
    "#ec4899",
    "#06b6d4",
];

export const LayoutViewer: React.FC<LayoutViewerProps> = ({
    polygon,
    fixtures,
    layouts,
    setLayouts,
}) => {
    const [activeIdx, setActiveIdx] = useState<number>(0);
    const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
    const [panOffset, setPanOffset] = useState<Point2D>({ x: 0, y: 0 });
    const [isPanning, setIsPanning] = useState<boolean>(false);
    const panStartRef = useRef<Point2D>({ x: 0, y: 0 });

    if (layouts.length === 0) {
        return null;
    }

    const currentLayout = layouts[activeIdx] || layouts[0];

    const snapToGrid = (valCm: number): number => {
        return Math.round(valCm / GRID_CM) * GRID_CM;
    };

    const handleMouseDown = (e: Konva.KonvaEventObject<MouseEvent>) => {
        if (e.evt.button === 1) {
            e.evt.preventDefault();
            setIsPanning(true);
            panStartRef.current = {
                x: e.evt.clientX - panOffset.x,
                y: e.evt.clientY - panOffset.y,
            };
        }
    };

    const handleMouseMove = (e: Konva.KonvaEventObject<MouseEvent>) => {
        if (!isPanning) return;
        setPanOffset({
            x: e.evt.clientX - panStartRef.current.x,
            y: e.evt.clientY - panStartRef.current.y,
        });
    };

    const handleMouseUp = (e: Konva.KonvaEventObject<MouseEvent>) => {
        if (e.evt.button === 1) {
            setIsPanning(false);
        }
    };

    const handleItemDragMove = (
        item: PlacedFurniture,
        e: Konva.KonvaEventObject<DragEvent>
    ) => {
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
                if (idx !== activeIdx) return layout;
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

    const handleRotateSelected = () => {
        if (!selectedItemId) return;
        setLayouts((prev) =>
            prev.map((layout, idx) => {
                if (idx !== activeIdx) return layout;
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

                        const newX = snapToGrid(cx - newW / 2);
                        const newY = snapToGrid(cy - newD / 2);
                        const newTotalX = snapToGrid(cx - newTotalW / 2);
                        const newTotalY = snapToGrid(cy - newTotalD / 2);

                        return {
                            ...it,
                            rotation: nextRot,
                            x_cm: newX,
                            y_cm: newY,
                            width_cm: newW,
                            depth_cm: newD,
                            total_x_cm: newTotalX,
                            total_y_cm: newTotalY,
                            total_width_cm: newTotalW,
                            total_depth_cm: newTotalD,
                        };
                    }),
                };
            })
        );
    };

    const centroid = polygon.reduce(
        (acc, p) => ({
            x: acc.x + p.x / (polygon.length || 1),
            y: acc.y + p.y / (polygon.length || 1),
        }),
        { x: 0, y: 0 }
    );

    const selectedItem = currentLayout.items.find((i) => i.id === selectedItemId);

    return (
        <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2 border-b pb-2">
                {layouts.map((layout, idx) => (
                    <button
                        key={layout.rank}
                        onClick={() => {
                            setActiveIdx(idx);
                            setSelectedItemId(null);
                        }}
                        className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${
                            idx === activeIdx
                                ? "bg-indigo-600 text-white shadow"
                                : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                        }`}
                    >
                        추천안 {layout.rank} (점수: {layout.score})
                    </button>
                ))}

                {selectedItem && (
                    <div className="ml-2 flex items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs">
                        <span className="font-semibold text-indigo-900">
                            {selectedItem.name}
                        </span>
                        <button
                            onClick={handleRotateSelected}
                            className="rounded bg-indigo-600 px-2.5 py-1 text-white hover:bg-indigo-700"
                        >
                            90° 회전
                        </button>
                    </div>
                )}

                <span className="ml-auto text-xs text-slate-500">
                    가구 드래그로 이동 / 휠클릭 드래그로 전체 이동
                </span>
            </div>

            <div
                className="overflow-hidden rounded-lg border border-slate-300 bg-white shadow"
                style={{ cursor: isPanning ? "grabbing" : "default" }}
                onMouseDown={(e) => {
                    if (e.button === 1) e.preventDefault();
                }}
            >
                <Stage
                    width={CANVAS_WIDTH}
                    height={CANVAS_HEIGHT}
                    onMouseDown={handleMouseDown}
                    onMouseMove={handleMouseMove}
                    onMouseUp={handleMouseUp}
                    onMouseLeave={() => setIsPanning(false)}
                    onClick={(e) => {
                        if (e.target === e.target.getStage()) {
                            setSelectedItemId(null);
                        }
                    }}
                >
                    <Layer x={panOffset.x} y={panOffset.y}>
                        {polygon.length >= 3 && (
                            <Line
                                points={polygon.flatMap((p) => [
                                    p.x * PX_PER_CM,
                                    p.y * PX_PER_CM,
                                ])}
                                closed
                                fill="#f8fafc"
                                stroke="#1e293b"
                                strokeWidth={5}
                                listening={false}
                            />
                        )}

                        {fixtures.map((fix) => {
                            const p1 = polygon[fix.edge_index];
                            const p2 = polygon[(fix.edge_index + 1) % polygon.length];
                            if (!p1 || !p2) return null;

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
                                fix.swing_direction === "inward" ? inwardSign : -inwardSign;

                            return (
                                <Group
                                    key={fix.id}
                                    x={fx}
                                    y={fy}
                                    rotation={angleDeg}
                                    listening={false}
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
                                                fill="rgba(245, 158, 11, 0.18)"
                                                stroke="#d97706"
                                                strokeWidth={1.5}
                                                dash={[4, 3]}
                                            />
                                            <Rect
                                                x={-wPx / 2}
                                                y={-3}
                                                width={wPx}
                                                height={6}
                                                fill="#b45309"
                                            />
                                        </>
                                    )}
                                    {fix.type === "window" && (
                                        <Rect
                                            x={-wPx / 2}
                                            y={-4}
                                            width={wPx}
                                            height={8}
                                            fill="#38bdf8"
                                            stroke="#0284c7"
                                            strokeWidth={1.5}
                                        />
                                    )}
                                    {fix.type === "outlet" && (
                                        <Circle
                                            x={0}
                                            y={0}
                                            radius={6}
                                            fill="#22c55e"
                                            stroke="#15803d"
                                            strokeWidth={2}
                                        />
                                    )}
                                </Group>
                            );
                        })}

                        {currentLayout.items.map((item, idx) => {
                            const color = PALETTE[idx % PALETTE.length];
                            const isSelected = item.id === selectedItemId;
                            const bodyOffsetX = (item.x_cm - item.total_x_cm) * PX_PER_CM;
                            const bodyOffsetY = (item.y_cm - item.total_y_cm) * PX_PER_CM;

                            return (
                                <Group
                                    key={item.id}
                                    x={item.total_x_cm * PX_PER_CM}
                                    y={item.total_y_cm * PX_PER_CM}
                                    draggable
                                    onClick={(e) => {
                                        e.cancelBubble = true;
                                        setSelectedItemId(item.id);
                                    }}
                                    onDragStart={(e) => {
                                        e.cancelBubble = true;
                                        setSelectedItemId(item.id);
                                    }}
                                    onDragMove={(e) => handleItemDragMove(item, e)}
                                    onMouseEnter={(e) => {
                                        const container = e.target.getStage()?.container();
                                        if (container) container.style.cursor = "move";
                                    }}
                                    onMouseLeave={(e) => {
                                        const container = e.target.getStage()?.container();
                                        if (container) container.style.cursor = "default";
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
                                    {/* 가구 본체 */}
                                    <Rect
                                        x={bodyOffsetX}
                                        y={bodyOffsetY}
                                        width={item.width_cm * PX_PER_CM}
                                        height={item.depth_cm * PX_PER_CM}
                                        fill={color}
                                        opacity={0.82}
                                        stroke={isSelected ? "#fbbf24" : "#0f172a"}
                                        strokeWidth={isSelected ? 3 : 1.5}
                                        cornerRadius={3}
                                    />
                                    <Text
                                        x={bodyOffsetX + 4}
                                        y={
                                            bodyOffsetY +
                                            (item.depth_cm * PX_PER_CM) / 2 -
                                            12
                                        }
                                        width={Math.max(20, item.width_cm * PX_PER_CM - 8)}
                                        align="center"
                                        text={`${item.name}\n(${item.width_cm}×${item.depth_cm})`}
                                        fontSize={11}
                                        fontStyle="bold"
                                        fill="#ffffff"
                                        listening={false}
                                    />
                                </Group>
                            );
                        })}
                    </Layer>
                </Stage>
            </div>
        </div>
    );
};
