"""Route generation: Valhalla (truck costing) with OSRM fallback, always aiming for 3 options.

Public routers return at most 1–2 alternatives, so when fewer than three distinct routes
come back we ask for detours through a "via" point offset sideways from the primary route,
and keep a detour only if it is genuinely different, does not double back on itself, and is
not unreasonably slower than the primary.
"""

from __future__ import annotations

import functools
import itertools
import logging
from collections.abc import Callable, Iterator, Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass

from django.conf import settings

from .geometry import (
    METERS_PER_MILE,
    LatLon,
    bearing_deg,
    cumulative_distances,
    decode_polyline,
    destination_point,
    has_backtrack,
    haversine_m,
    interpolate_along,
    overlap_ratio,
)
from .http import ProviderError, request_json

logger = logging.getLogger("clearway.routing")

TARGET_ROUTES = 3
TRACTOR_TRAILER_TARE_LBS = 35_000
LBS_PER_METRIC_TON = 2204.62
TRUCK_MAX_SPEED_MS = 65 * METERS_PER_MILE / 3600  # cap applied to car-profile (OSRM) speeds
MAX_DETOUR_TIME_RATIO = 1.5
MAX_OVERLAP = 0.8


class NoRouteError(Exception):
    pass


@dataclass
class Route:
    coords: list[LatLon]
    cum_m: list[float]
    drive_s: list[float]  # cumulative driving seconds at each vertex
    roads: dict[str, float]  # road name/ref -> metres driven on it, in order of first use
    provider: str

    @property
    def distance_m(self) -> float:
        return self.cum_m[-1]

    @property
    def total_drive_s(self) -> float:
        return self.drive_s[-1]


def concat(first: Route, second: Route) -> Route:
    """Join two consecutive routes that meet at a shared via point."""
    offset_t = first.drive_s[-1]
    coords = first.coords + second.coords[1:]
    times = first.drive_s + [t + offset_t for t in second.drive_s[1:]]
    roads = dict(first.roads)
    for name, length in second.roads.items():
        roads[name] = roads.get(name, 0.0) + length
    return Route(coords, cumulative_distances(coords), times, roads, first.provider)


def _times_from_segments(seg_time: Sequence[float]) -> list[float]:
    times = [0.0]
    for t in seg_time:
        times.append(times[-1] + t)
    return times


Fetcher = Callable[[Sequence[LatLon], float, int], list[Route]]


# ---------------------------------------------------------------- Valhalla


def _valhalla(locations: Sequence[LatLon], load_lbs: float, alternates: int) -> list[Route]:
    """Valhalla truck routing. Multi-stop requests are split per leg because the public
    server caps the summed straight-line distance of a request's locations (1,500 km)."""
    if len(locations) > 2:
        legs = [_valhalla([a, b], load_lbs, 0)[0] for a, b in itertools.pairwise(locations)]
        return [functools.reduce(concat, legs)]
    gross_t = (TRACTOR_TRAILER_TARE_LBS + load_lbs) / LBS_PER_METRIC_TON
    body = {
        # Detour via points only snap to major roads, to avoid spurs into side streets.
        "locations": [
            {"lat": lat, "lon": lon, "search_filter": {"min_road_class": "primary"}}
            if 0 < i < len(locations) - 1
            else {"lat": lat, "lon": lon}
            for i, (lat, lon) in enumerate(locations)
        ],
        "costing": "truck",
        "costing_options": {"truck": {"weight": round(gross_t, 2)}},
        "directions_options": {"units": "kilometers"},
        "alternates": alternates,
    }
    data = request_json("valhalla", "POST", settings.VALHALLA_URL, json=body)
    trips = [data["trip"]] + [alt["trip"] for alt in data.get("alternates", [])]
    return [_parse_valhalla_trip(t) for t in trips]


def _parse_valhalla_trip(trip: dict) -> Route:
    legs: list[Route] = []
    for leg in trip["legs"]:
        shape = decode_polyline(leg["shape"], 6)
        seg_time = [0.0] * (len(shape) - 1)
        roads: dict[str, float] = {}
        for m in leg.get("maneuvers", []):
            b, e = m["begin_shape_index"], m["end_shape_index"]
            lengths = [haversine_m(shape[k], shape[k + 1]) for k in range(b, e)]
            total = sum(lengths)
            for k, seg in zip(range(b, e), lengths, strict=True):
                seg_time[k] = m["time"] * (seg / total if total else 1 / len(lengths))
            for street in m.get("street_names", [])[:1]:
                roads[street] = roads.get(street, 0.0) + total
        legs.append(
            Route(
                shape,
                cumulative_distances(shape),
                _times_from_segments(seg_time),
                roads,
                "valhalla",
            )
        )
    return functools.reduce(concat, legs)


# ---------------------------------------------------------------- OSRM


def _osrm(locations: Sequence[LatLon], _load_lbs: float, alternates: int) -> list[Route]:
    path = ";".join(f"{lon:.6f},{lat:.6f}" for lat, lon in locations)
    params = {
        "alternatives": str(alternates) if alternates else "false",
        "overview": "full",
        "geometries": "geojson",
        "annotations": "distance,duration",
        "steps": "true",
    }
    data = request_json("osrm", "GET", f"{settings.OSRM_URL}/{path}", params=params)
    if data.get("code") != "Ok":
        raise ProviderError("osrm", data.get("message") or data.get("code", "no route"))
    return [_parse_osrm_route(r) for r in data["routes"]]


def _parse_osrm_route(route: dict) -> Route:
    coords = [(lat, lon) for lon, lat in route["geometry"]["coordinates"]]
    cum = cumulative_distances(coords)
    durations = [d for leg in route["legs"] for d in leg.get("annotation", {}).get("duration", [])]
    if len(durations) != len(coords) - 1:  # fall back to spreading total time by distance
        total = route["duration"]
        durations = [(cum[k + 1] - cum[k]) / cum[-1] * total for k in range(len(coords) - 1)]
    # OSRM's public server only has a car profile: cap speeds at a truck-realistic 65 mph.
    seg_time = [
        max(dur, (cum[k + 1] - cum[k]) / TRUCK_MAX_SPEED_MS) for k, dur in enumerate(durations)
    ]
    roads: dict[str, float] = {}
    for leg in route["legs"]:
        for step in leg.get("steps", []):
            name = (step.get("ref") or step.get("name") or "").split(";")[0].strip()
            if name:
                roads[name] = roads.get(name, 0.0) + step.get("distance", 0.0)
    return Route(coords, cum, _times_from_segments(seg_time), roads, "osrm")


def describe(routes: Sequence[Route]) -> list[str]:
    """Short 'via' labels that tell the routes apart: prefer each route's major roads that
    the other routes do not use heavily."""
    labels = []
    for r in routes:
        significant = [n for n, m in r.roads.items() if m >= 0.04 * r.distance_m]
        by_length = sorted(significant, key=lambda n: -r.roads[n])
        others = [o for o in routes if o is not r]
        unique = [
            n for n in by_length if all(o.roads.get(n, 0.0) < 0.5 * r.roads[n] for o in others)
        ]
        picks = (unique[:1] + [n for n in by_length if n not in unique[:1]])[:2]
        order = list(r.roads)
        labels.append(" · ".join(sorted(picks, key=order.index)) or "Local roads")
    return labels


# ---------------------------------------------------------------- orchestration


def _via_candidates(primary: Route) -> Iterator[LatLon]:
    total = primary.distance_m
    offset = min(160_000.0, max(20_000.0, 0.12 * total))
    for frac, mult in ((0.5, 1.0), (0.4, 1.0), (0.6, 1.0), (0.5, 1.8)):
        mid, _, _ = interpolate_along(primary.coords, primary.cum_m, total * frac)
        a, _, _ = interpolate_along(primary.coords, primary.cum_m, total * (frac - 0.08))
        b, _, _ = interpolate_along(primary.coords, primary.cum_m, total * (frac + 0.08))
        heading = bearing_deg(a, b)
        yield destination_point(mid, heading + 90, offset * mult)
        yield destination_point(mid, heading - 90, offset * mult)


def _is_acceptable(candidate: Route, existing: Sequence[Route]) -> bool:
    if candidate.total_drive_s > MAX_DETOUR_TIME_RATIO * existing[0].total_drive_s:
        return False
    if any(overlap_ratio(candidate.coords, r.coords) > MAX_OVERLAP for r in existing):
        return False
    return not has_backtrack(candidate.coords)


def _distinct(routes: Sequence[Route]) -> list[Route]:
    kept: list[Route] = []
    for r in routes:
        if all(overlap_ratio(r.coords, k.coords) <= 0.97 for k in kept):
            kept.append(r)
    return kept


def _fill_with_detours(
    fetch: Fetcher, origin: LatLon, dest: LatLon, load_lbs: float, routes: list[Route]
) -> list[Route]:
    candidates = list(_via_candidates(routes[0]))

    def attempt(via: LatLon) -> Route | None:
        try:
            return fetch([origin, via, dest], load_lbs, 0)[0]
        except ProviderError as exc:
            logger.info("detour via %s rejected: %s", via, exc.user_message)
            return None

    with ThreadPoolExecutor(max_workers=2) as pool:
        for i in range(0, len(candidates), 2):
            for route in pool.map(attempt, candidates[i : i + 2]):
                if route and len(routes) < TARGET_ROUTES and _is_acceptable(route, routes):
                    routes.append(route)
            if len(routes) >= TARGET_ROUTES:
                break
    return routes


def fetch_routes(origin: LatLon, dest: LatLon, load_lbs: float) -> tuple[list[Route], list[str]]:
    """Up to three distinct routes, primary (fastest) first, plus user-facing warnings."""
    warnings: list[str] = []
    providers: list[tuple[str, Fetcher]] = [("valhalla", _valhalla), ("osrm", _osrm)]
    last_error: ProviderError | None = None
    for name, fetch in providers:
        try:
            routes = _distinct(fetch([origin, dest], load_lbs, TARGET_ROUTES - 1))
        except ProviderError as exc:
            logger.warning("routing provider %s failed: %s", name, exc)
            last_error = exc
            continue
        if name != "valhalla":
            warnings.append(
                "Truck-specific routing is unavailable for this trip, so routes use standard "
                "road routing with truck speeds capped at 65 mph."
            )
        if len(routes) < TARGET_ROUTES:
            routes = _fill_with_detours(fetch, origin, dest, load_lbs, routes)
        if len(routes) < TARGET_ROUTES:
            warnings.append(
                f"Only {len(routes)} meaningfully different route(s) exist for this trip."
            )
        routes.sort(key=lambda r: r.total_drive_s)
        return routes, warnings
    message = last_error.user_message if last_error else "no route found"
    raise NoRouteError(f"Could not find a drivable route: {message}")
