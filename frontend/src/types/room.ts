export interface Point2D {
    x: number;
    y: number;
}

export type FixtureType = "door" | "window" | "outlet";

export interface WallFixture {
    id: string;
    type: FixtureType;
    edge_index: number;
    offset_ratio: number;
    width_cm: number;
    swing_direction: "inward" | "outward";
}

export type FurniturePreference =
    | "against_wall"
    | "near_window"
    | "near_outlet"
    | "away_from_door";

export interface FurnitureSpec {
    id: string;
    name: string;
    width_cm: number;
    depth_cm: number;
    clearance_front_cm: number;
    clearance_side_cm: number;
    preferences: FurniturePreference[];
}

export interface ParsedRequirementsResponse {
    room_purpose: string;
    furniture: FurnitureSpec[];
}

export interface PlacedFurniture {
    id: string;
    name: string;
    x_cm: number;
    y_cm: number;
    width_cm: number;
    depth_cm: number;
    rotation: 0 | 90 | 180 | 270;
    total_x_cm: number;
    total_y_cm: number;
    total_width_cm: number;
    total_depth_cm: number;
}

export interface LayoutCandidate {
    rank: number;
    score: number;
    items: PlacedFurniture[];
}
