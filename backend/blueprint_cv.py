import base64
import math
from typing import List, Optional, Tuple

import cv2
import numpy as np


def _decode_data_url(image_data_url: str) -> np.ndarray:
    _, b64_data = image_data_url.split(",", 1)
    raw = np.frombuffer(base64.b64decode(b64_data), dtype=np.uint8)
    img = cv2.imdecode(raw, cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError("이미지를 OpenCV로 디코딩할 수 없습니다.")
    return img


def _encode_jpeg_data_url(img_bgr: np.ndarray, quality: int = 90) -> str:
    ok, buf = cv2.imencode(".jpg", img_bgr, [int(cv2.IMWRITE_JPEG_QUALITY), quality])
    if not ok:
        raise ValueError("이미지 인코딩에 실패했습니다.")
    b64 = base64.b64encode(buf.tobytes()).decode("ascii")
    return f"data:image/jpeg;base64,{b64}"


def _orthogonalize_norm(pts: List[Tuple[float, float]], angle_tol_deg: float = 12.0) -> List[Tuple[float, float]]:
    if len(pts) < 3:
        return pts
    aligned: List[Tuple[float, float]] = [pts[0]]
    tan_tol = math.tan(math.radians(angle_tol_deg))
    for i in range(1, len(pts)):
        px, py = aligned[-1]
        cx, cy = pts[i]
        dx = cx - px
        dy = cy - py
        if abs(dx) > 0 and abs(dy) / abs(dx) <= tan_tol:
            aligned.append((cx, py))
        elif abs(dy) > 0 and abs(dx) / abs(dy) <= tan_tol:
            aligned.append((px, cy))
        else:
            aligned.append((cx, cy))

    fx, fy = aligned[0]
    lx, ly = aligned[-1]
    dx = fx - lx
    dy = fy - ly
    if abs(dx) > 0 and abs(dy) / abs(dx) <= tan_tol:
        aligned[-1] = (lx, fy)
    elif abs(dy) > 0 and abs(dx) / abs(dy) <= tan_tol:
        aligned[-1] = (fx, ly)
    return aligned


def extract_wall_polygon_cv(
    image_data_url: str,
) -> Tuple[Optional[List[Tuple[float, float]]], str, int, int]:
    """
    OpenCV로 평면도 이미지에서 벽체 윤곽선(다각형 꼭짓점 0~1000 정규화 좌표)을 추출하고,
    추출된 벽면 인덱스(E0, E1, ...)가 표시된 보조 이미지를 반환합니다.
    윤곽선 추출에 실패하면 vertices_norm으로 None을 반환합니다.
    """
    img = _decode_data_url(image_data_url)
    img_h, img_w = img.shape[:2]
    total_area = float(img_w * img_h)

    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    blurred = cv2.GaussianBlur(gray, (5, 5), 0)

    # 어두운 벽체 선 추출 (Otsu 이진화 반전: 벽 = 255, 배경 = 0)
    _, binary_inv = cv2.threshold(
        blurred, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU
    )

    # 문/창문 틈새를 메워 닫힌 방 윤곽선 형성
    k_size = max(5, int(min(img_w, img_h) * 0.025) | 1)
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (k_size, k_size))
    closed = cv2.morphologyEx(binary_inv, cv2.MORPH_CLOSE, kernel, iterations=2)

    contours, hierarchy = cv2.findContours(
        closed, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_SIMPLE
    )

    best_poly: Optional[np.ndarray] = None
    best_area = 0.0

    if contours:
        for idx, cnt in enumerate(contours):
            area = cv2.contourArea(cnt)
            # 이미지 전체 외곽 테두리(>93%)나 너무 작은 노이즈(<4%) 제외
            if area < total_area * 0.04 or area > total_area * 0.93:
                continue
            peri = cv2.arcLength(cnt, True)
            approx = cv2.approxPolyDP(cnt, 0.015 * peri, True)
            if 3 <= len(approx) <= 16 and area > best_area:
                best_area = area
                best_poly = approx

    annotated = img.copy()

    if best_poly is None:
        return None, _encode_jpeg_data_url(annotated), img_w, img_h

    raw_norm = [
        (
            round(float(pt[0][0]) / img_w * 1000.0, 1),
            round(float(pt[0][1]) / img_h * 1000.0, 1),
        )
        for pt in best_poly
    ]
    norm_pts = _orthogonalize_norm(raw_norm)

    # 시각화: 추출된 다각형 벽선과 벽면 번호(E0, E1, ...)를 이미지에 표시
    px_pts = np.array(
        [[int(x / 1000.0 * img_w), int(y / 1000.0 * img_h)] for x, y in norm_pts],
        dtype=np.int32,
    )
    cv2.polylines(annotated, [px_pts], isClosed=True, color=(37, 99, 235), thickness=3)

    n = len(px_pts)
    for i in range(n):
        p1 = px_pts[i]
        p2 = px_pts[(i + 1) % n]
        cv2.circle(annotated, tuple(p1), 6, (220, 38, 38), -1)
        mx = int((p1[0] + p2[0]) / 2)
        my = int((p1[1] + p2[1]) / 2)
        label = f"E{i}"
        cv2.rectangle(
            annotated,
            (mx - 18, my - 12),
            (mx + 18, my + 10),
            (255, 255, 255),
            -1,
        )
        cv2.rectangle(
            annotated,
            (mx - 18, my - 12),
            (mx + 18, my + 10),
            (37, 99, 235),
            1,
        )
        cv2.putText(
            annotated,
            label,
            (mx - 13, my + 5),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.5,
            (30, 64, 175),
            2,
            cv2.LINE_AA,
        )

    return norm_pts, _encode_jpeg_data_url(annotated), img_w, img_h
