"""Pure geometry helpers. Coordinates are (lat, lon) tuples in degrees unless noted."""

from __future__ import annotations

import bisect
import math
from collections.abc import Sequence

LatLon = tuple[float, float]

EARTH_RADIUS_M = 6_371_008.8
METERS_PER_MILE = 1609.344


def haversine_m(a: LatLon, b: LatLon) -> float:
    lat1, lon1 = math.radians(a[0]), math.radians(a[1])
    lat2, lon2 = math.radians(b[0]), math.radians(b[1])
    dlat, dlon = lat2 - lat1, lon2 - lon1
    h = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    return 2 * EARTH_RADIUS_M * math.asin(min(1.0, math.sqrt(h)))


def cumulative_distances(coords: Sequence[LatLon]) -> list[float]:
    cum = [0.0]
    for prev, cur in zip(coords, coords[1:], strict=False):
        cum.append(cum[-1] + haversine_m(prev, cur))
    return cum


def decode_polyline(encoded: str, precision: int = 6) -> list[LatLon]:
    """Decode a Google-style encoded polyline (Valhalla uses precision 6)."""
    factor = 10**precision
    coords: list[LatLon] = []
    index = lat = lon = 0
    length = len(encoded)
    while index < length:
        deltas = []
        for _ in range(2):
            shift = result = 0
            while True:
                byte = ord(encoded[index]) - 63
                index += 1
                result |= (byte & 0x1F) << shift
                shift += 5
                if byte < 0x20:
                    break
            deltas.append(~(result >> 1) if result & 1 else result >> 1)
        lat += deltas[0]
        lon += deltas[1]
        coords.append((lat / factor, lon / factor))
    return coords


def interpolate_along(
    coords: Sequence[LatLon], cum: Sequence[float], target_m: float
) -> tuple[LatLon, int, float]:
    """Point at `target_m` metres along the line.

    Returns (point, segment_index, fraction) where the point lies on the segment
    coords[segment_index] -> coords[segment_index + 1] at `fraction` of its length.
    """
    if target_m <= 0:
        return coords[0], 0, 0.0
    if target_m >= cum[-1]:
        last = len(coords) - 1
        return coords[-1], max(0, last - 1), 1.0
    i = bisect.bisect_right(cum, target_m) - 1
    seg_len = cum[i + 1] - cum[i]
    frac = 0.0 if seg_len == 0 else (target_m - cum[i]) / seg_len
    a, b = coords[i], coords[i + 1]
    return (a[0] + (b[0] - a[0]) * frac, a[1] + (b[1] - a[1]) * frac), i, frac


def interpolate_series(cum: Sequence[float], values: Sequence[float], target_m: float) -> float:
    """Linearly interpolate a per-vertex series (e.g. cumulative time) at a distance."""
    if target_m <= 0:
        return values[0]
    if target_m >= cum[-1]:
        return values[-1]
    i = bisect.bisect_right(cum, target_m) - 1
    seg_len = cum[i + 1] - cum[i]
    frac = 0.0 if seg_len == 0 else (target_m - cum[i]) / seg_len
    return values[i] + (values[i + 1] - values[i]) * frac


def slice_line(
    coords: Sequence[LatLon], cum: Sequence[float], start_m: float, end_m: float
) -> list[LatLon]:
    """Sub-line between two distances, with interpolated end points."""
    start_pt, start_i, _ = interpolate_along(coords, cum, start_m)
    end_pt, end_i, _ = interpolate_along(coords, cum, end_m)
    interior = [coords[k] for k in range(start_i + 1, end_i + 1) if start_m < cum[k] < end_m]
    return [start_pt, *interior, end_pt]


def destination_point(origin: LatLon, bearing_deg: float, distance_m: float) -> LatLon:
    lat1, lon1 = math.radians(origin[0]), math.radians(origin[1])
    brg = math.radians(bearing_deg)
    d = distance_m / EARTH_RADIUS_M
    lat2 = math.asin(math.sin(lat1) * math.cos(d) + math.cos(lat1) * math.sin(d) * math.cos(brg))
    lon2 = lon1 + math.atan2(
        math.sin(brg) * math.sin(d) * math.cos(lat1), math.cos(d) - math.sin(lat1) * math.sin(lat2)
    )
    return math.degrees(lat2), (math.degrees(lon2) + 540) % 360 - 180


def bearing_deg(a: LatLon, b: LatLon) -> float:
    lat1, lat2 = math.radians(a[0]), math.radians(b[0])
    dlon = math.radians(b[1] - a[1])
    x = math.sin(dlon) * math.cos(lat2)
    y = math.cos(lat1) * math.sin(lat2) - math.sin(lat1) * math.cos(lat2) * math.cos(dlon)
    return (math.degrees(math.atan2(x, y)) + 360) % 360


def _perp_sq_dist(p: LatLon, a: LatLon, b: LatLon, cos_lat: float) -> float:
    """Squared distance from p to segment ab in a locally scaled lat/lon plane."""
    ax, ay = a[1] * cos_lat, a[0]
    bx, by = b[1] * cos_lat, b[0]
    px, py = p[1] * cos_lat, p[0]
    dx, dy = bx - ax, by - ay
    if dx == 0 and dy == 0:
        return (px - ax) ** 2 + (py - ay) ** 2
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    cx, cy = ax + t * dx, ay + t * dy
    return (px - cx) ** 2 + (py - cy) ** 2


def simplify_indices(coords: Sequence[LatLon], tolerance_deg: float) -> list[int]:
    """Ramer-Douglas-Peucker (iterative). Returns kept vertex indices, always keeping ends."""
    n = len(coords)
    if n <= 2:
        return list(range(n))
    cos_lat = math.cos(math.radians(sum(c[0] for c in coords) / n))
    tol_sq = tolerance_deg**2
    keep = [False] * n
    keep[0] = keep[-1] = True
    stack = [(0, n - 1)]
    while stack:
        first, last = stack.pop()
        max_d, idx = -1.0, -1
        for k in range(first + 1, last):
            d = _perp_sq_dist(coords[k], coords[first], coords[last], cos_lat)
            if d > max_d:
                max_d, idx = d, k
        if idx != -1 and max_d > tol_sq:
            keep[idx] = True
            stack.append((first, idx))
            stack.append((idx, last))
    return [i for i, k in enumerate(keep) if k]


def simplify(coords: Sequence[LatLon], tolerance_deg: float) -> list[LatLon]:
    return [coords[i] for i in simplify_indices(coords, tolerance_deg)]


def resample(coords: Sequence[LatLon], cum: Sequence[float], step_m: float) -> list[LatLon]:
    """Evenly spaced points every `step_m` metres, including both ends."""
    total = cum[-1]
    if total == 0:
        return [coords[0]]
    count = max(1, math.ceil(total / step_m))
    return [interpolate_along(coords, cum, total * k / count)[0] for k in range(count + 1)]


class PointIndex:
    """Grid hash for fast 'is any indexed point within radius' queries."""

    def __init__(self, points: Sequence[LatLon], cell_deg: float):
        self.cell = cell_deg
        self.grid: dict[tuple[int, int], list[LatLon]] = {}
        for p in points:
            self.add(p)

    def add(self, p: LatLon) -> None:
        self.grid.setdefault(self._key(p), []).append(p)

    def _key(self, p: LatLon) -> tuple[int, int]:
        return math.floor(p[0] / self.cell), math.floor(p[1] / self.cell)

    def nearest_within(self, p: LatLon, radius_m: float) -> bool:
        ky, kx = self._key(p)
        # Longitude cells shrink with latitude; widen the search to compensate.
        lon_span = math.ceil(1 / max(0.2, math.cos(math.radians(p[0]))))
        for dy in (-1, 0, 1):
            for dx in range(-lon_span, lon_span + 1):
                for q in self.grid.get((ky + dy, kx + dx), ()):
                    if haversine_m(p, q) <= radius_m:
                        return True
        return False


def overlap_ratio(
    line: Sequence[LatLon], other: Sequence[LatLon], *, tolerance_m: float = 600.0
) -> float:
    """Share of `line` (sampled every ~1 km) lying within tolerance of `other`."""
    a = resample(line, cumulative_distances(line), 1000.0)
    b = resample(other, cumulative_distances(other), 500.0)
    index = PointIndex(b, cell_deg=0.01)
    hits = sum(1 for p in a if index.nearest_within(p, tolerance_m))
    return hits / len(a)


def has_backtrack(
    coords: Sequence[LatLon], *, min_gap_m: float = 8000.0, tolerance_m: float = 250.0
) -> bool:
    """True when the line doubles back over itself (e.g. an out-and-back spur to a via point)."""
    samples = resample(coords, cumulative_distances(coords), 1000.0)
    gap = max(1, int(min_gap_m // 1000))
    earlier = PointIndex([], cell_deg=0.01)
    for j, point in enumerate(samples):
        if j >= gap:
            earlier.add(samples[j - gap])
        if earlier.nearest_within(point, tolerance_m):
            return True
    return False
