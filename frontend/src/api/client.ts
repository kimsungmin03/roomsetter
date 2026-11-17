import {
    FurnitureSpec,
    LayoutCandidate,
    ParsedRequirementsResponse,
    Point2D,
    WallFixture,
} from "../types/room";

export async function parseRequirements(
    prompt: string
): Promise<ParsedRequirementsResponse> {
    const res = await fetch("/api/parse-requirements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt }),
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
    furniture: FurnitureSpec[]
): Promise<LayoutCandidate[]> {
    const res = await fetch("/api/optimize-layout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ polygon, fixtures, furniture }),
    });
    if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || "배치 최적화에 실패했습니다.");
    }
    const data = await res.json();
    return data.layouts;
}
