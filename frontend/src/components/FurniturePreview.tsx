import React from "react";

interface FurniturePreviewProps {
    typeKey: string;
    name: string;
    widthCm: number;
    depthCm: number;
    clearanceFrontCm: number;
    clearanceSideCm: number;
    isFloorItem?: boolean;
    againstWall?: boolean;
}

const SPRITE_KEYS = new Set([
    "bed",
    "desk",
    "hanger",
    "sofa",
    "table",
    "bookshelf",
    "fridge",
    "rug",
]);

const PREVIEW_BOX_W = 210;
const PREVIEW_BOX_H = 148;
const PADDING_PX = 18;

export const FurniturePreview: React.FC<FurniturePreviewProps> = ({
    typeKey,
    name,
    widthCm,
    depthCm,
    clearanceFrontCm,
    clearanceSideCm,
    isFloorItem = false,
    againstWall = false,
}) => {
    const safeW = Math.max(20, widthCm || 20);
    const safeD = Math.max(20, depthCm || 20);
    const frontC = isFloorItem ? 0 : Math.max(0, clearanceFrontCm || 0);
    const sideC = isFloorItem ? 0 : Math.max(0, clearanceSideCm || 0);

    const totalW = safeW + sideC * 2;
    const totalD = safeD + frontC;

    const availW = PREVIEW_BOX_W - PADDING_PX * 2;
    const availH = PREVIEW_BOX_H - PADDING_PX * 2;
    const pxPerCm = Math.min(availW / totalW, availH / totalD);

    const totalWPx = Math.max(12, totalW * pxPerCm);
    const totalDPx = Math.max(12, totalD * pxPerCm);
    const bodyWPx = Math.max(10, safeW * pxPerCm);
    const bodyDPx = Math.max(10, safeD * pxPerCm);
    const sideOffsetPx = sideC * pxPerCm;

    const hasSprite = SPRITE_KEYS.has(typeKey);

    return (
        <div className="flex flex-col items-center rounded-lg border border-slate-200 bg-white p-3">
            <div className="mb-1.5 flex w-full items-center justify-between text-[11px] font-semibold text-slate-700">
                <span>가구 미리보기</span>
                <span className="font-normal text-slate-500">
                    {safeW}×{safeD} cm
                </span>
            </div>

            <div
                className="relative flex items-center justify-center rounded border border-slate-100 bg-slate-50/80"
                style={{
                    width: PREVIEW_BOX_W,
                    height: PREVIEW_BOX_H,
                    backgroundImage:
                        "radial-gradient(#cbd5e1 1px, transparent 1px)",
                    backgroundSize: "12px 12px",
                }}
            >
                {/* 총 점유 영역 (가구 + 여유공간) */}
                <div
                    className="relative"
                    style={{ width: totalWPx, height: totalDPx }}
                >
                    {(frontC > 0 || sideC > 0) && (
                        <div
                            className="absolute inset-0 rounded border border-dashed border-amber-500 bg-amber-100/40"
                            title="여유공간 포함 영역"
                        />
                    )}

                    {/* 벽면 방향 표시 (-y 위쪽) */}
                    {againstWall && !isFloorItem && (
                        <div
                            className="absolute -top-2.5 flex items-center justify-center text-[9px] font-semibold text-blue-600"
                            style={{ left: sideOffsetPx, width: bodyWPx }}
                        >
                            ▲ 벽면
                        </div>
                    )}

                    {/* 가구 본체 */}
                    <div
                        className="absolute top-0 overflow-hidden rounded-sm shadow-sm"
                        style={{
                            left: sideOffsetPx,
                            width: bodyWPx,
                            height: bodyDPx,
                        }}
                    >
                        {hasSprite ? (
                            <img
                                src={`/furniture/${typeKey}.svg`}
                                alt={name}
                                className="h-full w-full object-fill"
                            />
                        ) : (
                            <div className="flex h-full w-full items-center justify-center border-2 border-slate-600 bg-blue-100 px-1 text-center text-[10px] font-bold text-slate-800">
                                {name}
                            </div>
                        )}
                    </div>

                    {/* 앞여유 라벨 */}
                    {frontC > 0 && (
                        <div
                            className="absolute bottom-0.5 flex items-center justify-center text-[9px] font-medium text-amber-800"
                            style={{ left: sideOffsetPx, width: bodyWPx }}
                        >
                            앞 여유 {frontC}cm
                        </div>
                    )}
                </div>
            </div>

            <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5 text-[10px] text-slate-500">
                <span>
                    총 점유: <strong className="text-slate-700">{totalW}×{totalD}cm</strong>
                </span>
                {isFloorItem ? (
                    <span className="rounded bg-amber-100 px-1.5 py-0.5 font-medium text-amber-800">
                        바닥 아이템
                    </span>
                ) : (
                    sideC > 0 && <span>· 옆 여유 각 {sideC}cm</span>
                )}
            </div>
        </div>
    );
};
