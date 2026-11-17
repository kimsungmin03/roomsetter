import math
from typing import List, Literal, Tuple

from ortools.sat.python import cp_model
from pydantic import BaseModel, Field
from shapely.geometry import LineString, Point as ShapelyPoint, Polygon, box


GRID_UNIT_CM = 10


class Point2D(BaseModel):
    x: float
    y: float


class WallFixture(BaseModel):
    id: str
    type: Literal["door", "window", "outlet"]
    edge_index: int
    offset_ratio: float = Field(ge=0.0, le=1.0)
    width_cm: float = 90.0
    swing_direction: Literal["inward", "outward"] = "inward"


class FurnitureSpec(BaseModel):
    id: str
    name: str
    width_cm: int = Field(gt=0)
    depth_cm: int = Field(gt=0)
    clearance_front_cm: int = Field(ge=0, default=60)
    clearance_side_cm: int = Field(ge=0, default=10)
    preferences: List[
        Literal["against_wall", "near_window", "near_outlet", "away_from_door"]
    ] = Field(default_factory=list)


class PlacedFurniture(BaseModel):
    id: str
    name: str
    x_cm: float
    y_cm: float
    width_cm: float
    depth_cm: float
    rotation: Literal[0, 90, 180, 270]
    total_x_cm: float
    total_y_cm: float
    total_width_cm: float
    total_depth_cm: float


class LayoutCandidate(BaseModel):
    rank: int
    score: int
    items: List[PlacedFurniture]


def _get_fixture_world_coords(
    polygon_pts: List[Point2D],
    fixture: WallFixture,
) -> Tuple[float, float, Tuple[float, float], Tuple[float, float]]:
    """벽면 부착물의 실제 좌표(cm)와 해당 벽면의 단위 방향/법선 벡터를 반환합니다."""
    n = len(polygon_pts)
    p1 = polygon_pts[fixture.edge_index % n]
    p2 = polygon_pts[(fixture.edge_index + 1) % n]

    fx = p1.x + (p2.x - p1.x) * fixture.offset_ratio
    fy = p1.y + (p2.y - p1.y) * fixture.offset_ratio

    dx = p2.x - p1.x
    dy = p2.y - p1.y
    length = math.hypot(dx, dy) or 1.0
    ux, uy = dx / length, dy / length
    nx, ny = -uy, ux
    return fx, fy, (ux, uy), (nx, ny)


def _build_grid_obstacles(
    room_poly: Polygon,
    polygon_pts: List[Point2D],
    fixtures: List[WallFixture],
    origin_x: float,
    origin_y: float,
    grid_w: int,
    grid_h: int,
) -> Tuple[List[Tuple[int, int, int, int]], List[List[bool]]]:
    """
    외접 직사각형 내부의 Void 영역과 출입문 회전 반경을 탐지하여
    10cm 단위 그리드 고정 장애물 직사각형 목록 (gx, gy, gw, gh)으로 변환합니다.
    """
    door_swing_geoms = []
    for fix in fixtures:
        if fix.type != "door":
            continue
        fx, fy, (ux, uy), (nx, ny) = _get_fixture_world_coords(polygon_pts, fix)
        hinge_x = fx - ux * (fix.width_cm / 2.0)
        hinge_y = fy - uy * (fix.width_cm / 2.0)
        swing_circle = ShapelyPoint(hinge_x, hinge_y).buffer(fix.width_cm)

        probe_pt = ShapelyPoint(fx + nx * 5.0, fy + ny * 5.0)
        inward_sign = 1.0 if room_poly.contains(probe_pt) else -1.0
        target_sign = inward_sign if fix.swing_direction == "inward" else -inward_sign

        big = fix.width_cm * 2.0 + 100.0
        half_plane_pts = [
            (fx - ux * big, fy - uy * big),
            (fx + ux * big, fy + uy * big),
            (fx + ux * big + nx * target_sign * big, fy + uy * big + ny * target_sign * big),
            (fx - ux * big + nx * target_sign * big, fy - uy * big + ny * target_sign * big),
        ]
        half_plane = Polygon(half_plane_pts)
        swing_arc = swing_circle.intersection(half_plane)

        if fix.swing_direction == "inward":
            swing_arc = swing_arc.intersection(room_poly)

        if not swing_arc.is_empty:
            door_swing_geoms.append(swing_arc)

    blocked_grid = [[False] * grid_w for _ in range(grid_h)]
    for gy in range(grid_h):
        cy0 = origin_y + gy * GRID_UNIT_CM
        cy1 = cy0 + GRID_UNIT_CM
        for gx in range(grid_w):
            cx0 = origin_x + gx * GRID_UNIT_CM
            cx1 = cx0 + GRID_UNIT_CM
            cell_box = box(cx0, cy0, cx1, cy1)

            if not room_poly.covers(cell_box):
                blocked_grid[gy][gx] = True
                continue

            for swing_geom in door_swing_geoms:
                if cell_box.intersects(swing_geom):
                    blocked_grid[gy][gx] = True
                    break

    obstacles: List[Tuple[int, int, int, int]] = []
    for gy in range(grid_h):
        gx = 0
        while gx < grid_w:
            if not blocked_grid[gy][gx]:
                gx += 1
                continue
            start_x = gx
            while gx < grid_w and blocked_grid[gy][gx]:
                gx += 1
            obstacles.append((start_x, gy, gx - start_x, 1))

    return obstacles, blocked_grid


def _build_wall_proximity_table(
    room_poly: Polygon,
    origin_x: float,
    origin_y: float,
    grid_w: int,
    grid_h: int,
) -> List[int]:
    """
    각 그리드 셀 중심에서 다각형 실제 벽면(Exterior)까지의 거리를 계산해
    벽 밀착 가산점 테이블(flat array: gy * grid_w + gx)을 생성합니다.
    """
    exterior_line = LineString(room_poly.exterior.coords)
    scores = [0] * (grid_w * grid_h)
    for gy in range(grid_h):
        cy = origin_y + (gy + 0.5) * GRID_UNIT_CM
        for gx in range(grid_w):
            cx = origin_x + (gx + 0.5) * GRID_UNIT_CM
            dist_cm = exterior_line.distance(ShapelyPoint(cx, cy))
            if dist_cm <= 15.0:
                score = 20
            elif dist_cm <= 60.0:
                score = max(0, int(20 - (dist_cm - 15.0) / 3.0))
            else:
                score = 0
            scores[gy * grid_w + gx] = score
    return scores


def _get_rotated_dimensions(
    item: FurnitureSpec,
    rotation: int,
) -> Tuple[int, int, int, int, int, int]:
    """
    회전 각도(0, 90, 180, 270)에 따른 그리드 단위 치수를 반환합니다.
    반환값: (total_w, total_h, body_dx, body_dy, body_w, body_h)
    """
    bw = max(1, math.ceil(item.width_cm / GRID_UNIT_CM))
    bd = max(1, math.ceil(item.depth_cm / GRID_UNIT_CM))
    cf = math.ceil(item.clearance_front_cm / GRID_UNIT_CM)
    cs = math.ceil(item.clearance_side_cm / GRID_UNIT_CM)

    if rotation == 0:
        return bw + 2 * cs, bd + cf, cs, 0, bw, bd
    elif rotation == 90:
        return bd + cf, bw + 2 * cs, cf, cs, bd, bw
    elif rotation == 180:
        return bw + 2 * cs, bd + cf, cs, cf, bw, bd
    else:
        return bd + cf, bw + 2 * cs, 0, cs, bd, bw


def optimize_room_layout(
    polygon: List[Point2D],
    fixtures: List[WallFixture],
    furniture: List[FurnitureSpec],
    top_k: int = 3,
) -> List[LayoutCandidate]:
    """
    다각형 방과 고정 장애물(Void, 문 반경), 가구 스펙을 받아
    OR-Tools CP-SAT으로 상위 K개의 서로 다른 최적 배치안을 계산합니다.
    """
    if len(polygon) < 3:
        raise ValueError("다각형은 최소 3개의 꼭짓점이 필요합니다.")

    room_poly = Polygon([(p.x, p.y) for p in polygon])
    if not room_poly.is_valid:
        room_poly = room_poly.buffer(0)
    if room_poly.is_empty or room_poly.area <= 0:
        raise ValueError("유효한 다각형 면적이 아닙니다.")

    min_x, min_y, max_x, max_y = room_poly.bounds
    origin_x = math.floor(min_x / GRID_UNIT_CM) * GRID_UNIT_CM
    origin_y = math.floor(min_y / GRID_UNIT_CM) * GRID_UNIT_CM
    grid_w = max(1, math.ceil((max_x - origin_x) / GRID_UNIT_CM))
    grid_h = max(1, math.ceil((max_y - origin_y) / GRID_UNIT_CM))

    obstacles, _ = _build_grid_obstacles(
        room_poly, polygon, fixtures, origin_x, origin_y, grid_w, grid_h
    )
    wall_score_table = _build_wall_proximity_table(
        room_poly, origin_x, origin_y, grid_w, grid_h
    )

    window_pts: List[Tuple[int, int]] = []
    outlet_pts: List[Tuple[int, int]] = []
    door_pts: List[Tuple[int, int]] = []
    for fix in fixtures:
        fx, fy, _, _ = _get_fixture_world_coords(polygon, fix)
        gx = max(0, min(grid_w - 1, int(round((fx - origin_x) / GRID_UNIT_CM))))
        gy = max(0, min(grid_h - 1, int(round((fy - origin_y) / GRID_UNIT_CM))))
        if fix.type == "window":
            window_pts.append((gx, gy))
        elif fix.type == "outlet":
            outlet_pts.append((gx, gy))
        elif fix.type == "door":
            door_pts.append((gx, gy))

    candidates: List[LayoutCandidate] = []
    previous_solutions: List[List[Tuple[int, int, int]]] = []
    max_manhattan = grid_w + grid_h

    for rank_idx in range(1, top_k + 1):
        model = cp_model.CpModel()
        x_intervals = []
        y_intervals = []

        for idx, (ox, oy, ow, oh) in enumerate(obstacles):
            x_intervals.append(
                model.NewFixedSizeIntervalVar(ox, ow, f"obs_x_{idx}")
            )
            y_intervals.append(
                model.NewFixedSizeIntervalVar(oy, oh, f"obs_y_{idx}")
            )

        item_vars = []
        objective_terms = []

        for i, item in enumerate(furniture):
            rot_options = [0, 90, 180, 270]
            rot_bools = [model.NewBoolVar(f"rot_{i}_{r}") for r in rot_options]
            model.AddExactlyOne(rot_bools)

            max_dim = max(grid_w, grid_h)
            tx = model.NewIntVar(0, grid_w - 1, f"tx_{i}")
            ty = model.NewIntVar(0, grid_h - 1, f"ty_{i}")
            tw = model.NewIntVar(1, max_dim, f"tw_{i}")
            th = model.NewIntVar(1, max_dim, f"th_{i}")
            tx_end = model.NewIntVar(1, grid_w, f"tx_end_{i}")
            ty_end = model.NewIntVar(1, grid_h, f"ty_end_{i}")

            bx = model.NewIntVar(0, grid_w - 1, f"bx_{i}")
            by = model.NewIntVar(0, grid_h - 1, f"by_{i}")
            bw_var = model.NewIntVar(1, max_dim, f"bw_{i}")
            bh_var = model.NewIntVar(1, max_dim, f"bh_{i}")

            cx = model.NewIntVar(0, grid_w - 1, f"cx_{i}")
            cy = model.NewIntVar(0, grid_h - 1, f"cy_{i}")

            for r_idx, rot in enumerate(rot_options):
                r_tw, r_th, b_dx, b_dy, b_w, b_h = _get_rotated_dimensions(item, rot)
                if r_tw > grid_w or r_th > grid_h:
                    model.Add(rot_bools[r_idx] == 0)
                    continue

                b = rot_bools[r_idx]
                model.Add(tw == r_tw).OnlyEnforceIf(b)
                model.Add(th == r_th).OnlyEnforceIf(b)
                model.Add(tx + r_tw <= grid_w).OnlyEnforceIf(b)
                model.Add(ty + r_th <= grid_h).OnlyEnforceIf(b)

                model.Add(bx == tx + b_dx).OnlyEnforceIf(b)
                model.Add(by == ty + b_dy).OnlyEnforceIf(b)
                model.Add(bw_var == b_w).OnlyEnforceIf(b)
                model.Add(bh_var == b_h).OnlyEnforceIf(b)
                model.Add(cx == tx + b_dx + b_w // 2).OnlyEnforceIf(b)
                model.Add(cy == ty + b_dy + b_h // 2).OnlyEnforceIf(b)

            model.Add(tx_end == tx + tw)
            model.Add(ty_end == ty + th)

            x_iv = model.NewIntervalVar(tx, tw, tx_end, f"x_iv_{i}")
            y_iv = model.NewIntervalVar(ty, th, ty_end, f"y_iv_{i}")
            x_intervals.append(x_iv)
            y_intervals.append(y_iv)

            if "against_wall" in item.preferences:
                cell_idx = model.NewIntVar(0, grid_w * grid_h - 1, f"widx_{i}")
                model.Add(cell_idx == by * grid_w + bx)
                w_score = model.NewIntVar(0, 20, f"wscore_{i}")
                model.AddElement(cell_idx, wall_score_table, w_score)
                objective_terms.append(w_score * 5)

            if "near_window" in item.preferences and window_pts:
                wx, wy = window_pts[0]
                dx_abs = model.NewIntVar(0, grid_w, f"wdx_{i}")
                dy_abs = model.NewIntVar(0, grid_h, f"wdy_{i}")
                model.AddAbsEquality(dx_abs, cx - wx)
                model.AddAbsEquality(dy_abs, cy - wy)
                dist_var = model.NewIntVar(0, max_manhattan, f"wdist_{i}")
                model.Add(dist_var == dx_abs + dy_abs)
                objective_terms.append((max_manhattan - dist_var) * 2)

            if "near_outlet" in item.preferences and outlet_pts:
                best_outlet_scores = []
                for o_idx, (ox, oy) in enumerate(outlet_pts):
                    dx_abs = model.NewIntVar(0, grid_w, f"odx_{i}_{o_idx}")
                    dy_abs = model.NewIntVar(0, grid_h, f"ody_{i}_{o_idx}")
                    model.AddAbsEquality(dx_abs, cx - ox)
                    model.AddAbsEquality(dy_abs, cy - oy)
                    o_score = model.NewIntVar(0, max_manhattan, f"oscore_{i}_{o_idx}")
                    model.Add(o_score == max_manhattan - (dx_abs + dy_abs))
                    best_outlet_scores.append(o_score)
                max_o_score = model.NewIntVar(0, max_manhattan, f"max_oscore_{i}")
                model.AddMaxEquality(max_o_score, best_outlet_scores)
                objective_terms.append(max_o_score * 2)

            if "away_from_door" in item.preferences and door_pts:
                ddx, ddy = door_pts[0]
                dx_abs = model.NewIntVar(0, grid_w, f"ddx_{i}")
                dy_abs = model.NewIntVar(0, grid_h, f"ddy_{i}")
                model.AddAbsEquality(dx_abs, cx - ddx)
                model.AddAbsEquality(dy_abs, cy - ddy)
                objective_terms.append(dx_abs + dy_abs)

            item_vars.append((tx, ty, tw, th, bx, by, bw_var, bh_var, rot_bools))

        model.AddNoOverlap2D(x_intervals, y_intervals)

        min_shift = max(4, grid_w // 6)
        for prev_sol in previous_solutions:
            diff_bools = []
            for i, (tx, ty, _, _, _, _, _, _, rot_bools) in enumerate(item_vars):
                prev_x, prev_y, prev_rot_idx = prev_sol[i]
                moved = model.NewBoolVar(f"moved_{rank_idx}_{i}_{len(diff_bools)}")
                dx_prev = model.NewIntVar(0, grid_w, f"dxp_{rank_idx}_{i}_{len(diff_bools)}")
                dy_prev = model.NewIntVar(0, grid_h, f"dyp_{rank_idx}_{i}_{len(diff_bools)}")
                model.AddAbsEquality(dx_prev, tx - prev_x)
                model.AddAbsEquality(dy_prev, ty - prev_y)
                model.Add(dx_prev + dy_prev >= min_shift).OnlyEnforceIf(moved)
                diff_bools.append(moved)
                diff_bools.append(rot_bools[prev_rot_idx].Not())
            model.AddBoolOr(diff_bools)

        if objective_terms:
            model.Maximize(sum(objective_terms))

        solver = cp_model.CpSolver()
        solver.parameters.max_time_in_seconds = 5.0
        solver.parameters.num_search_workers = 4
        status = solver.Solve(model)

        if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
            break

        placed_items: List[PlacedFurniture] = []
        current_sol_sig: List[Tuple[int, int, int]] = []
        rot_options = [0, 90, 180, 270]

        for i, item in enumerate(furniture):
            tx, ty, tw, th, bx, by, bw_v, bh_v, rot_bools = item_vars[i]
            rot_idx = next(idx for idx, b in enumerate(rot_bools) if solver.Value(b) == 1)
            rot_deg = rot_options[rot_idx]

            val_tx = solver.Value(tx)
            val_ty = solver.Value(ty)
            val_tw = solver.Value(tw)
            val_th = solver.Value(th)
            val_bx = solver.Value(bx)
            val_by = solver.Value(by)
            val_bw = solver.Value(bw_v)
            val_bh = solver.Value(bh_v)

            current_sol_sig.append((val_tx, val_ty, rot_idx))
            placed_items.append(
                PlacedFurniture(
                    id=item.id,
                    name=item.name,
                    x_cm=origin_x + val_bx * GRID_UNIT_CM,
                    y_cm=origin_y + val_by * GRID_UNIT_CM,
                    width_cm=val_bw * GRID_UNIT_CM,
                    depth_cm=val_bh * GRID_UNIT_CM,
                    rotation=rot_deg,
                    total_x_cm=origin_x + val_tx * GRID_UNIT_CM,
                    total_y_cm=origin_y + val_ty * GRID_UNIT_CM,
                    total_width_cm=val_tw * GRID_UNIT_CM,
                    total_depth_cm=val_th * GRID_UNIT_CM,
                )
            )

        previous_solutions.append(current_sol_sig)
        candidates.append(
            LayoutCandidate(
                rank=rank_idx,
                score=int(solver.ObjectiveValue()) if objective_terms else 0,
                items=placed_items,
            )
        )

    return candidates
