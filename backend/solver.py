import math
from typing import Any, List, Literal, Optional, Tuple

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
    hinge_side: Literal["left", "right"] = "left"
    wall_id: Optional[str] = None


class FurnitureSpec(BaseModel):
    id: str
    name: str
    width_cm: int = Field(gt=0)
    depth_cm: int = Field(gt=0)
    clearance_front_cm: int = Field(ge=0, default=40)
    clearance_side_cm: int = Field(ge=0, default=0)
    is_floor_item: bool = False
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
    is_floor_item: bool = False


class LayoutCandidate(BaseModel):
    rank: int
    score: int
    items: List[PlacedFurniture]


def _get_fixture_world_coords(
    polygon_pts: List[Point2D],
    fixture: WallFixture,
    interior_wall_map: Optional[dict] = None,
) -> Tuple[float, float, Tuple[float, float], Tuple[float, float]]:
    """벽면 부착물의 실제 좌표(cm)와 해당 벽면의 단위 방향/법선 벡터를 반환합니다."""
    if fixture.wall_id and interior_wall_map and fixture.wall_id in interior_wall_map:
        wpts = interior_wall_map[fixture.wall_id]
        if len(wpts) >= 2:
            idx = max(0, min(len(wpts) - 2, fixture.edge_index))
            p1 = wpts[idx]
            p2 = wpts[idx + 1]
        else:
            n = len(polygon_pts)
            p1 = polygon_pts[fixture.edge_index % n]
            p2 = polygon_pts[(fixture.edge_index + 1) % n]
    else:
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


def _merge_grid_rle(grid: List[List[bool]], grid_w: int, grid_h: int) -> List[Tuple[int, int, int, int]]:
    obstacles: List[Tuple[int, int, int, int]] = []
    for gy in range(grid_h):
        gx = 0
        while gx < grid_w:
            if not grid[gy][gx]:
                gx += 1
                continue
            start_x = gx
            while gx < grid_w and grid[gy][gx]:
                gx += 1
            obstacles.append((start_x, gy, gx - start_x, 1))
    return obstacles


def _build_grid_obstacles(
    room_poly: Polygon,
    polygon_pts: List[Point2D],
    fixtures: List[WallFixture],
    origin_x: float,
    origin_y: float,
    grid_w: int,
    grid_h: int,
    interior_walls: Optional[List[List[Point2D]]] = None,
    interior_wall_map: Optional[dict] = None,
    sub_rooms: Optional[List[Any]] = None,
) -> Tuple[List[Tuple[int, int, int, int]], List[Tuple[int, int, int, int]]]:
    """
    외접 직사각형 내부의 Void 영역과 출입문 회전 반경을 분리하여
    10cm 단위 그리드 고정 장애물 직사각형 목록 (void_obstacles, door_obstacles)을 반환합니다.
    """
    door_swing_geoms = []
    for fix in fixtures:
        if fix.type != "door":
            continue
        fx, fy, (ux, uy), (nx, ny) = _get_fixture_world_coords(
            polygon_pts, fix, interior_wall_map
        )
        hinge_sign = -1.0 if fix.hinge_side == "left" else 1.0
        hinge_x = fx + hinge_sign * ux * (fix.width_cm / 2.0)
        hinge_y = fy + hinge_sign * uy * (fix.width_cm / 2.0)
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

    extra_void_geoms = []
    for wall_pts in interior_walls or []:
        if len(wall_pts) >= 2:
            line = LineString([(p.x, p.y) for p in wall_pts])
            if not line.is_empty:
                extra_void_geoms.append(line.buffer(4.5))

    for sub in sub_rooms or []:
        pts = getattr(sub, "polygon", None) or []
        if len(pts) < 3:
            continue
        sub_poly = Polygon([(p.x, p.y) for p in pts])
        if not sub_poly.is_valid:
            sub_poly = sub_poly.buffer(0)
        if sub_poly.is_empty:
            continue
        if getattr(sub, "exclude_furniture", False):
            extra_void_geoms.append(sub_poly)
        else:
            extra_void_geoms.append(LineString(sub_poly.exterior.coords).buffer(4.5))

    void_grid = [[False] * grid_w for _ in range(grid_h)]
    door_grid = [[False] * grid_w for _ in range(grid_h)]
    for gy in range(grid_h):
        cy0 = origin_y + gy * GRID_UNIT_CM
        cy1 = cy0 + GRID_UNIT_CM
        for gx in range(grid_w):
            cx0 = origin_x + gx * GRID_UNIT_CM
            cx1 = cx0 + GRID_UNIT_CM
            cell_box = box(cx0, cy0, cx1, cy1)

            if not room_poly.covers(cell_box):
                void_grid[gy][gx] = True
                continue

            if any(cell_box.intersects(g) for g in extra_void_geoms):
                void_grid[gy][gx] = True
                continue

            for swing_geom in door_swing_geoms:
                if cell_box.intersects(swing_geom):
                    door_grid[gy][gx] = True
                    break

    return _merge_grid_rle(void_grid, grid_w, grid_h), _merge_grid_rle(door_grid, grid_w, grid_h)


def _build_wall_proximity_table(
    room_poly: Polygon,
    origin_x: float,
    origin_y: float,
    grid_w: int,
    grid_h: int,
    interior_walls: Optional[List[List[Point2D]]] = None,
    sub_rooms: Optional[List[Any]] = None,
) -> List[int]:
    """
    각 그리드 셀 중심에서 다각형 실제 벽면(Exterior) 및 내부 벽면까지의 거리를 계산해
    벽 밀착 가산점 테이블(flat array: gy * grid_w + gx)을 생성합니다.
    """
    wall_lines = [LineString(room_poly.exterior.coords)]
    for wall_pts in interior_walls or []:
        if len(wall_pts) >= 2:
            wall_lines.append(LineString([(p.x, p.y) for p in wall_pts]))
    for sub in sub_rooms or []:
        pts = getattr(sub, "polygon", None) or []
        if len(pts) >= 3:
            wall_lines.append(LineString([(p.x, p.y) for p in pts] + [(pts[0].x, pts[0].y)]))

    scores = [0] * (grid_w * grid_h)
    for gy in range(grid_h):
        cy = origin_y + (gy + 0.5) * GRID_UNIT_CM
        for gx in range(grid_w):
            cx = origin_x + (gx + 0.5) * GRID_UNIT_CM
            pt = ShapelyPoint(cx, cy)
            dist_cm = min(line.distance(pt) for line in wall_lines)
            if dist_cm <= 6.0:
                score = 30
            elif dist_cm <= 16.0:
                score = 15
            elif dist_cm <= 60.0:
                score = max(0, int(15 - (dist_cm - 16.0) / 3.0))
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
    측면 여유 공간(clearance_side_cm)은 한쪽 면만 열어두도록 적용해 과도한 여백을 방지합니다.
    반환값: (total_w, total_h, body_dx, body_dy, body_w, body_h)
    """
    bw = max(1, math.ceil(item.width_cm / GRID_UNIT_CM))
    bd = max(1, math.ceil(item.depth_cm / GRID_UNIT_CM))
    cf = math.ceil(item.clearance_front_cm / GRID_UNIT_CM)
    cs = math.ceil(item.clearance_side_cm / GRID_UNIT_CM)

    if rotation == 0:
        return bw + cs, bd + cf, 0, 0, bw, bd
    elif rotation == 90:
        return bd + cf, bw + cs, cf, 0, bd, bw
    elif rotation == 180:
        return bw + cs, bd + cf, cs, cf, bw, bd
    else:
        return bd + cf, bw + cs, 0, cs, bd, bw


def optimize_room_layout(
    polygon: List[Point2D],
    fixtures: List[WallFixture],
    furniture: List[FurnitureSpec],
    top_k: int = 3,
    interior_walls: Optional[List[List[Point2D]]] = None,
    interior_wall_items: Optional[List[Any]] = None,
    sub_rooms: Optional[List[Any]] = None,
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

    interior_wall_map = {
        w.id: w.points for w in (interior_wall_items or []) if getattr(w, "id", None)
    }

    void_obstacles, door_obstacles = _build_grid_obstacles(
        room_poly,
        polygon,
        fixtures,
        origin_x,
        origin_y,
        grid_w,
        grid_h,
        interior_walls=interior_walls,
        interior_wall_map=interior_wall_map,
        sub_rooms=sub_rooms,
    )
    wall_score_table = _build_wall_proximity_table(
        room_poly,
        origin_x,
        origin_y,
        grid_w,
        grid_h,
        interior_walls=interior_walls,
        sub_rooms=sub_rooms,
    )

    window_pts: List[Tuple[int, int]] = []
    outlet_pts: List[Tuple[int, int]] = []
    door_pts: List[Tuple[int, int]] = []
    for fix in fixtures:
        fx, fy, _, _ = _get_fixture_world_coords(polygon, fix, interior_wall_map)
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
        body_x_intervals = []
        body_y_intervals = []
        floor_x_intervals = []
        floor_y_intervals = []

        for idx, (ox, oy, ow, oh) in enumerate(void_obstacles):
            x_intervals.append(
                model.NewFixedSizeIntervalVar(ox, ow, f"void_x_{idx}")
            )
            y_intervals.append(
                model.NewFixedSizeIntervalVar(oy, oh, f"void_y_{idx}")
            )
            floor_x_intervals.append(
                model.NewFixedSizeIntervalVar(ox, ow, f"fvoid_x_{idx}")
            )
            floor_y_intervals.append(
                model.NewFixedSizeIntervalVar(oy, oh, f"fvoid_y_{idx}")
            )

        for idx, (ox, oy, ow, oh) in enumerate(door_obstacles):
            body_x_intervals.append(
                model.NewFixedSizeIntervalVar(ox, ow, f"door_x_{idx}")
            )
            body_y_intervals.append(
                model.NewFixedSizeIntervalVar(oy, oh, f"door_y_{idx}")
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

            is_floor = (
                item.is_floor_item
                or "rug" in item.id.lower()
                or "러그" in item.name
                or "카펫" in item.name
            )
            if is_floor:
                # 러그 등 바닥 아이템은 일반 가구/여유공간/문 반경과 겹침 허용 (Void와 러그끼리만 분리)
                floor_x_intervals.append(x_iv)
                floor_y_intervals.append(y_iv)
            else:
                x_intervals.append(x_iv)
                y_intervals.append(y_iv)

                bx_iv_end = model.NewIntVar(1, grid_w, f"bx_ive_{i}")
                by_iv_end = model.NewIntVar(1, grid_h, f"by_ive_{i}")
                model.Add(bx_iv_end == bx + bw_var)
                model.Add(by_iv_end == by + bh_var)
                body_x_intervals.append(
                    model.NewIntervalVar(bx, bw_var, bx_iv_end, f"bx_iv_{i}")
                )
                body_y_intervals.append(
                    model.NewIntervalVar(by, bh_var, by_iv_end, f"by_iv_{i}")
                )

            # 본체 외곽/벽면 밀착 보너스 (러그는 벽에 붙이지 않고 중앙/여유공간 선호)
            bx_end = model.NewIntVar(0, grid_w - 1, f"bxe_{i}")
            by_end = model.NewIntVar(0, grid_h - 1, f"bye_{i}")
            model.Add(bx_end == bx + bw_var - 1)
            model.Add(by_end == by + bh_var - 1)

            if is_floor:
                center_x = grid_w // 2
                center_y = grid_h // 2
                cdx = model.NewIntVar(0, grid_w, f"cdx_{i}")
                cdy = model.NewIntVar(0, grid_h, f"cdy_{i}")
                model.AddAbsEquality(cdx, cx - center_x)
                model.AddAbsEquality(cdy, cy - center_y)
                objective_terms.append((max_manhattan - (cdx + cdy)) * 2)
            else:
                wall_weight = 4 if "against_wall" in item.preferences else 1

                at_left = model.NewBoolVar(f"at_l_{i}")
                at_right = model.NewBoolVar(f"at_r_{i}")
                at_top = model.NewBoolVar(f"at_t_{i}")
                at_bottom = model.NewBoolVar(f"at_b_{i}")
                model.Add(bx == 0).OnlyEnforceIf(at_left)
                model.Add(bx_end == grid_w - 1).OnlyEnforceIf(at_right)
                model.Add(by == 0).OnlyEnforceIf(at_top)
                model.Add(by_end == grid_h - 1).OnlyEnforceIf(at_bottom)
                objective_terms.append(
                    (at_left + at_right + at_top + at_bottom) * (25 * wall_weight)
                )

            if "near_window" in item.preferences and window_pts:
                wx, wy = window_pts[0]
                dx_abs = model.NewIntVar(0, grid_w, f"wdx_{i}")
                dy_abs = model.NewIntVar(0, grid_h, f"wdy_{i}")
                model.AddAbsEquality(dx_abs, cx - wx)
                model.AddAbsEquality(dy_abs, cy - wy)
                dist_var = model.NewIntVar(0, max_manhattan, f"wdist_{i}")
                model.Add(dist_var == dx_abs + dy_abs)
                objective_terms.append((max_manhattan - dist_var) * 1)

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

        # 전체 영역(본체+여유공간)은 Void 및 다른 가구와 겹침 금지
        model.AddNoOverlap2D(x_intervals, y_intervals)
        # 본체 영역만 출입문 회전 반경과 겹침 금지 (여유공간은 문 반경과 겹침 허용)
        if door_obstacles:
            model.AddNoOverlap2D(body_x_intervals, body_y_intervals)
        # 러그 등 바닥 아이템은 Void 밖으로 나가지 않도록 제한 (다른 가구와는 겹침 허용)
        if len(floor_x_intervals) > len(void_obstacles):
            model.AddNoOverlap2D(floor_x_intervals, floor_y_intervals)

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
            is_floor = (
                item.is_floor_item
                or "rug" in item.id.lower()
                or "러그" in item.name
                or "카펫" in item.name
            )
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
                    is_floor_item=is_floor,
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
