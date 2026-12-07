import {
    FurnitureSpec,
    InteriorWall,
    LayoutCandidate,
    ParsedBlueprintResponse,
    ParsedRequirementsResponse,
    Point2D,
    SubRoom,
    WallFixture,
} from "../types/room";

export interface LlmStatus {
    provider: string;
    text_model: string;
    vision_models: string[];
    base_url: string | null;
    ollama_reachable: boolean | null;
    model_installed: boolean | null;
    installed_models: string[];
}

export async function fetchLlmStatus(): Promise<LlmStatus> {
    const res = await fetch("/api/llm-status");
    if (!res.ok) {
        throw new Error("LLM 상태 조회에 실패했습니다.");
    }
    return res.json();
}

export async function parseRequirements(
    prompt: string,
    roomSizeSummary?: string
): Promise<ParsedRequirementsResponse> {
    const res = await fetch("/api/parse-requirements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            prompt,
            room_size_summary: roomSizeSummary || null,
        }),
    });
    if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || "자연어 요구사항 파싱에 실패했습니다.");
    }
    return res.json();
}

export async function optimizeLayout(
    polygon: Point2D[],
    fixtures: WallFixture[],
    furniture: FurnitureSpec[],
    interiorWalls?: InteriorWall[],
    subRooms?: SubRoom[]
): Promise<LayoutCandidate[]> {
    const res = await fetch("/api/optimize-layout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            polygon,
            fixtures,
            furniture,
            interior_walls: interiorWalls?.map((w) => w.points) ?? [],
            interior_wall_items: interiorWalls ?? [],
            sub_rooms: subRooms ?? [],
        }),
    });
    if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || "배치 최적화에 실패했습니다.");
    }
    const data = await res.json();
    return data.layouts;
}

export async function parseBlueprint(params: {
    imageDataUrl: string;
    referenceWidthCm?: number;
    referenceHeightCm?: number;
    notes?: string;
}): Promise<ParsedBlueprintResponse> {
    const res = await fetch("/api/parse-blueprint", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            image_data_url: params.imageDataUrl,
            reference_width_cm: params.referenceWidthCm || null,
            reference_height_cm: params.referenceHeightCm || null,
            notes: params.notes || null,
        }),
    });
    if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || "설계도 도면 분석에 실패했습니다.");
    }
    return res.json();
}
