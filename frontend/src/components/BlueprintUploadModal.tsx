import React, { useRef, useState } from "react";
import { parseBlueprint } from "../api/client";
import { ParsedBlueprintResponse } from "../types/room";

interface BlueprintUploadModalProps {
    isOpen: boolean;
    onClose: () => void;
    onApply: (result: ParsedBlueprintResponse, imageDataUrl: string) => void;
    onApplyUnderlayOnly: (
        imageDataUrl: string,
        naturalWidth: number,
        naturalHeight: number,
        refWidthCm?: number,
        refHeightCm?: number
    ) => void;
}

const MAX_DIM_PX = 1600;

interface PreparedImage {
    dataUrl: string;
    width: number;
    height: number;
}

function readAndResizeImage(file: File): Promise<PreparedImage> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error("이미지 파일을 읽을 수 없습니다."));
        reader.onload = () => {
            const dataUrl = reader.result as string;
            const img = new Image();
            img.onerror = () => reject(new Error("올바른 이미지 형식이 아닙니다."));
            img.onload = () => {
                const { width, height } = img;
                if (width <= MAX_DIM_PX && height <= MAX_DIM_PX) {
                    resolve({ dataUrl, width, height });
                    return;
                }
                const ratio = Math.min(MAX_DIM_PX / width, MAX_DIM_PX / height);
                const targetW = Math.round(width * ratio);
                const targetH = Math.round(height * ratio);
                const canvas = document.createElement("canvas");
                canvas.width = targetW;
                canvas.height = targetH;
                const ctx = canvas.getContext("2d");
                if (!ctx) {
                    resolve({ dataUrl, width, height });
                    return;
                }
                ctx.drawImage(img, 0, 0, targetW, targetH);
                resolve({
                    dataUrl: canvas.toDataURL("image/jpeg", 0.88),
                    width: targetW,
                    height: targetH,
                });
            };
            img.src = dataUrl;
        };
        reader.readAsDataURL(file);
    });
}

export const BlueprintUploadModal: React.FC<BlueprintUploadModalProps> = ({
    isOpen,
    onClose,
    onApply,
    onApplyUnderlayOnly,
}) => {
    const fileInputRef = useRef<HTMLInputElement>(null);
    const [imageDataUrl, setImageDataUrl] = useState<string>("");
    const [imageSize, setImageSize] = useState<{ width: number; height: number } | null>(
        null
    );
    const [fileName, setFileName] = useState<string>("");
    const [refWidth, setRefWidth] = useState<string>("");
    const [refHeight, setRefHeight] = useState<string>("");
    const [refUnit, setRefUnit] = useState<"mm" | "cm">("mm");
    const [notes, setNotes] = useState<string>("");
    const [isDragging, setIsDragging] = useState<boolean>(false);
    const [loading, setLoading] = useState<boolean>(false);
    const [errorMsg, setErrorMsg] = useState<string>("");

    if (!isOpen) return null;

    const handleFileSelected = async (file: File | undefined) => {
        if (!file) return;
        if (!file.type.startsWith("image/")) {
            setErrorMsg("JPG, PNG, WEBP 등 이미지 파일만 업로드할 수 있습니다.");
            return;
        }
        setErrorMsg("");
        try {
            const prepared = await readAndResizeImage(file);
            setImageDataUrl(prepared.dataUrl);
            setImageSize({ width: prepared.width, height: prepared.height });
            setFileName(file.name);
        } catch (err) {
            setErrorMsg(
                err instanceof Error ? err.message : "이미지 처리 중 오류가 발생했습니다."
            );
        }
    };

    const parseReferenceCm = () => {
        const rawW = Number(refWidth);
        const rawH = Number(refHeight);
        const parsedW = rawW > 0 ? Math.round(refUnit === "mm" ? rawW / 10 : rawW) : 0;
        const parsedH = rawH > 0 ? Math.round(refUnit === "mm" ? rawH / 10 : rawH) : 0;
        return {
            w: parsedW >= 20 ? parsedW : undefined,
            h: parsedH >= 20 ? parsedH : undefined,
        };
    };

    const handlePlaceUnderlayOnly = () => {
        if (!imageDataUrl || !imageSize) {
            setErrorMsg("먼저 도면 이미지를 선택해 주세요.");
            return;
        }
        setErrorMsg("");
        const { w, h } = parseReferenceCm();
        onApplyUnderlayOnly(imageDataUrl, imageSize.width, imageSize.height, w, h);
        onClose();
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!imageDataUrl) {
            setErrorMsg("먼저 설계도 도면 이미지를 선택해 주세요.");
            return;
        }
        setErrorMsg("");
        setLoading(true);
        try {
            const rawW = Number(refWidth);
            const rawH = Number(refHeight);
            const parsedW = rawW > 0 ? Math.round(refUnit === "mm" ? rawW / 10 : rawW) : 0;
            const parsedH = rawH > 0 ? Math.round(refUnit === "mm" ? rawH / 10 : rawH) : 0;
            const result = await parseBlueprint({
                imageDataUrl,
                referenceWidthCm: parsedW >= 100 ? parsedW : undefined,
                referenceHeightCm: parsedH >= 100 ? parsedH : undefined,
                notes: notes.trim() || undefined,
            });
            onApply(result, imageDataUrl);
            onClose();
        } catch (err) {
            setErrorMsg(
                err instanceof Error ? err.message : "도면 분석 중 오류가 발생했습니다."
            );
        } finally {
            setLoading(false);
        }
    };

    return (
        <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
            onClick={() => !loading && onClose()}
        >
            <div
                className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-xl bg-white p-5 shadow-xl"
                onClick={(e) => e.stopPropagation()}
            >
                <div className="mb-4 flex items-center justify-between border-b pb-3">
                    <div>
                        <h2 className="text-base font-bold text-slate-900">
                            도면 이미지 불러오기
                        </h2>
                        <p className="text-xs text-slate-500">
                            AI로 방을 자동 추출하거나, 반투명 밑그림으로만 깔아 직접 그릴 수 있습니다.
                        </p>
                    </div>
                    <button
                        type="button"
                        disabled={loading}
                        onClick={onClose}
                        className="rounded px-2 py-1 text-sm font-bold text-slate-500 hover:bg-slate-100 disabled:opacity-40"
                    >
                        ✕
                    </button>
                </div>

                <form onSubmit={handleSubmit} className="space-y-4">
                    <div
                        onDragOver={(e) => {
                            e.preventDefault();
                            setIsDragging(true);
                        }}
                        onDragLeave={() => setIsDragging(false)}
                        onDrop={(e) => {
                            e.preventDefault();
                            setIsDragging(false);
                            handleFileSelected(e.dataTransfer.files?.[0]);
                        }}
                        onClick={() => fileInputRef.current?.click()}
                        className={`flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed p-5 text-center transition ${
                            isDragging
                                ? "border-blue-500 bg-blue-50"
                                : "border-slate-300 bg-slate-50 hover:border-blue-400 hover:bg-slate-100/70"
                        }`}
                    >
                        <input
                            ref={fileInputRef}
                            type="file"
                            accept="image/jpeg,image/png,image/webp,image/*"
                            className="hidden"
                            onChange={(e) => handleFileSelected(e.target.files?.[0])}
                        />
                        {imageDataUrl ? (
                            <div className="flex flex-col items-center gap-2">
                                <img
                                    src={imageDataUrl}
                                    alt="업로드된 도면 미리보기"
                                    className="max-h-56 rounded border border-slate-200 bg-white object-contain shadow-sm"
                                />
                                <span className="text-xs font-medium text-slate-600">
                                    {fileName} (클릭하여 다른 이미지 선택)
                                </span>
                            </div>
                        ) : (
                            <div className="space-y-1 py-4">
                                <div className="text-sm font-semibold text-slate-700">
                                    도면 이미지 파일을 드래그하거나 클릭하여 업로드
                                </div>
                                <div className="text-xs text-slate-400">
                                    JPG, PNG, WEBP 지원 (치수가 적혀 있으면 더 정확합니다)
                                </div>
                            </div>
                        )}
                    </div>

                    <div className="space-y-2">
                        <div className="flex items-center justify-between">
                            <span className="text-xs font-medium text-slate-700">
                                기준 치수 입력 (선택 · 도면 기본 단위 mm)
                            </span>
                            <div className="inline-flex rounded border border-slate-300 bg-slate-100 p-0.5 text-[11px]">
                                <button
                                    type="button"
                                    onClick={() => setRefUnit("mm")}
                                    className={`rounded px-2 py-0.5 font-semibold ${
                                        refUnit === "mm"
                                            ? "bg-white text-blue-600 shadow-sm"
                                            : "text-slate-600"
                                    }`}
                                >
                                    mm
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setRefUnit("cm")}
                                    className={`rounded px-2 py-0.5 font-semibold ${
                                        refUnit === "cm"
                                            ? "bg-white text-blue-600 shadow-sm"
                                            : "text-slate-600"
                                    }`}
                                >
                                    cm
                                </button>
                            </div>
                        </div>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <div>
                                <label className="mb-1 block text-xs font-medium text-slate-600">
                                    기준 가로 길이 ({refUnit})
                                </label>
                                <input
                                    type="number"
                                    min={refUnit === "mm" ? 1000 : 100}
                                    max={refUnit === "mm" ? 30000 : 3000}
                                    step={refUnit === "mm" ? 100 : 10}
                                    value={refWidth}
                                    onChange={(e) => setRefWidth(e.target.value)}
                                    placeholder={
                                        refUnit === "mm"
                                            ? "예: 3600 (360cm)"
                                            : "예: 360"
                                    }
                                    className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs focus:border-blue-500 focus:outline-none"
                                />
                            </div>
                            <div>
                                <label className="mb-1 block text-xs font-medium text-slate-600">
                                    기준 세로 길이 ({refUnit})
                                </label>
                                <input
                                    type="number"
                                    min={refUnit === "mm" ? 1000 : 100}
                                    max={refUnit === "mm" ? 30000 : 3000}
                                    step={refUnit === "mm" ? 100 : 10}
                                    value={refHeight}
                                    onChange={(e) => setRefHeight(e.target.value)}
                                    placeholder={
                                        refUnit === "mm"
                                            ? "예: 3200 (320cm)"
                                            : "예: 320"
                                    }
                                    className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs focus:border-blue-500 focus:outline-none"
                                />
                            </div>
                        </div>
                    </div>

                    <div>
                        <label className="mb-1 block text-xs font-medium text-slate-700">
                            참고 메모 (선택)
                        </label>
                        <input
                            type="text"
                            value={notes}
                            onChange={(e) => setNotes(e.target.value)}
                            placeholder="예: 큰 방 하나만 인식해줘 / 아래쪽 벽에 현관문이 있어"
                            className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs focus:border-blue-500 focus:outline-none"
                        />
                    </div>

                    {errorMsg && (
                        <div className="rounded border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                            {errorMsg}
                        </div>
                    )}

                    <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-3">
                        <button
                            type="button"
                            disabled={loading}
                            onClick={onClose}
                            className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                        >
                            취소
                        </button>
                        <button
                            type="button"
                            disabled={loading || !imageDataUrl}
                            onClick={handlePlaceUnderlayOnly}
                            className="rounded-lg border border-emerald-600 bg-emerald-50 px-4 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
                        >
                            밑그림으로만 깔기 (직접 그리기)
                        </button>
                        <button
                            type="submit"
                            disabled={loading || !imageDataUrl}
                            className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                        >
                            {loading ? "AI 도면 분석 중..." : "AI 방 구조 자동 생성"}
                        </button>
                    </div>
                </form>
            </div>
        </div>
    );
};
