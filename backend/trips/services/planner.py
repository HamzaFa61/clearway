"""Trip planning orchestration: routes → checkpoints → ETAs → weather → risk → recommendation."""

from __future__ import annotations

import bisect
from dataclasses import dataclass
from datetime import datetime, timedelta

from . import hos
from .geometry import (
    METERS_PER_MILE,
    LatLon,
    interpolate_along,
    interpolate_series,
    simplify,
    slice_line,
)
from .recommend import RouteRiskSummary, explain, rank, weighted_summary
from .risk import RiskLevel, WeatherSample, assess
from .routing import Route, describe, fetch_routes
from .weather import fetch_hourly

GEOMETRY_TOLERANCE_DEG = 0.0004  # ~40 m; keeps payloads small without visible error
TRACK_STEP_M = 2 * METERS_PER_MILE


@dataclass(frozen=True)
class PlanInput:
    origin: LatLon
    destination: LatLon
    origin_label: str
    destination_label: str
    departure: datetime  # timezone-aware
    load_lbs: float
    interval_miles: int
    hos_enabled: bool = False


@dataclass(frozen=True)
class Checkpoint:
    index: int
    distance_m: float
    point: LatLon
    drive_s: float
    elapsed_s: float


def checkpoint_distances(total_m: float, interval_m: float) -> list[float]:
    """0, N, 2N, … and the destination. A trailing gap under 20% of N is absorbed."""
    marks = [0.0]
    d = interval_m
    while d < total_m:
        marks.append(d)
        d += interval_m
    if len(marks) > 1 and total_m - marks[-1] < 0.2 * interval_m:
        marks.pop()
    marks.append(total_m)
    return marks


def ownership_bounds(distances: list[float]) -> list[tuple[float, float]]:
    """Each checkpoint 'owns' the stretch of road closer to it than to its neighbours."""
    bounds = []
    for i, d in enumerate(distances):
        start = 0.0 if i == 0 else (distances[i - 1] + d) / 2
        end = distances[-1] if i == len(distances) - 1 else (d + distances[i + 1]) / 2
        bounds.append((start, end))
    return bounds


def distance_at_drive_time(route: Route, drive_s: float) -> float:
    times = route.drive_s
    i = bisect.bisect_left(times, drive_s)
    if i <= 0:
        return 0.0
    if i >= len(times):
        return route.distance_m
    span = times[i] - times[i - 1]
    frac = 0.0 if span == 0 else (drive_s - times[i - 1]) / span
    return route.cum_m[i - 1] + (route.cum_m[i] - route.cum_m[i - 1]) * frac


def build_checkpoints(route: Route, interval_miles: int, hos_enabled: bool) -> list[Checkpoint]:
    out = []
    for i, d in enumerate(checkpoint_distances(route.distance_m, interval_miles * METERS_PER_MILE)):
        point, _, _ = interpolate_along(route.coords, route.cum_m, d)
        drive = interpolate_series(route.cum_m, route.drive_s, d)
        out.append(Checkpoint(i, d, point, drive, hos.elapsed_seconds(drive, enabled=hos_enabled)))
    return out


def _lonlat(points: list[LatLon]) -> list[list[float]]:
    return [[round(lon, 5), round(lat, 5)] for lat, lon in points]


def _track(route: Route, stops: list[hos.Stop], hos_enabled: bool) -> list[list[float]]:
    """[elapsed_s, lon, lat] samples so the client can place the truck at any clock time."""
    entries: list[tuple[float, LatLon]] = []
    d = 0.0
    while True:
        d = min(d, route.distance_m)
        drive = interpolate_series(route.cum_m, route.drive_s, d)
        point, _, _ = interpolate_along(route.coords, route.cum_m, d)
        entries.append((hos.elapsed_seconds(drive, enabled=hos_enabled), point))
        if d >= route.distance_m:
            break
        d += TRACK_STEP_M
    for stop in stops:
        point, _, _ = interpolate_along(
            route.coords, route.cum_m, distance_at_drive_time(route, stop.drive_s)
        )
        entries.append((stop.elapsed_s, point))
        entries.append((stop.elapsed_s + stop.duration_s, point))
    entries.sort(key=lambda e: e[0])
    return [[round(t), round(p[1], 5), round(p[0], 5)] for t, p in entries]


def _segments(
    route: Route, bounds: list[tuple[float, float]], levels: list[RiskLevel]
) -> list[dict]:
    """Contiguous stretches of equal risk, merged, for colouring the route line."""
    merged: list[tuple[float, float, RiskLevel]] = []
    for (start, end), level in zip(bounds, levels, strict=True):
        if merged and merged[-1][2] == level:
            merged[-1] = (merged[-1][0], end, level)
        else:
            merged.append((start, end, level))
    return [
        {
            "level": level.key,
            "start_mi": round(start / METERS_PER_MILE, 2),
            "end_mi": round(end / METERS_PER_MILE, 2),
            "coordinates": _lonlat(
                simplify(slice_line(route.coords, route.cum_m, start, end), GEOMETRY_TOLERANCE_DEG)
            ),
        }
        for start, end, level in merged
        if end > start
    ]


def plan_trip(inp: PlanInput) -> dict:
    routes, warnings = fetch_routes(inp.origin, inp.destination, inp.load_lbs)
    labels = describe(routes)
    per_route_cps = [build_checkpoints(r, inp.interval_miles, inp.hos_enabled) for r in routes]

    latest = max(cps[-1].elapsed_s for cps in per_route_cps)
    flat = [cp for cps in per_route_cps for cp in cps]
    forecasts = fetch_hourly(
        [cp.point for cp in flat], inp.departure, inp.departure + timedelta(seconds=latest + 3600)
    )
    forecast_by_cp = dict(zip((id(cp) for cp in flat), forecasts, strict=True))

    built: list[dict] = []
    summaries: list[RouteRiskSummary] = []
    for n, (route, cps) in enumerate(zip(routes, per_route_cps, strict=True)):
        route_id = chr(ord("A") + n)
        name = f"Route {route_id}"
        bounds = ownership_bounds([cp.distance_m for cp in cps])
        checkpoints, levels, owned = [], [], []
        for cp, (start, end) in zip(cps, bounds, strict=True):
            eta = inp.departure + timedelta(seconds=cp.elapsed_s)
            wx = forecast_by_cp[id(cp)].at(eta)
            risk = assess(WeatherSample(wx.wind_mph, wx.rain_in_hr, wx.snow_in_hr), inp.load_lbs)
            levels.append(risk.level)
            owned.append(((end - start) / METERS_PER_MILE, risk.level))
            checkpoints.append(
                {
                    "index": cp.index,
                    "mile": round(cp.distance_m / METERS_PER_MILE, 1),
                    "lon": round(cp.point[1], 5),
                    "lat": round(cp.point[0], 5),
                    "eta": eta.isoformat(),
                    "elapsed_s": round(cp.elapsed_s),
                    "weather": {
                        "wind_mph": round(wx.wind_mph, 1),
                        "gust_mph": round(wx.gust_mph, 1),
                        "rain_in_hr": round(wx.rain_in_hr, 3),
                        "snow_in_hr": round(wx.snow_in_hr, 3),
                        "temp_f": round(wx.temp_f),
                        "weather_code": wx.weather_code,
                    },
                    "risk": {
                        "level": risk.level.key,
                        "score": int(risk.level),
                        "wind": risk.wind_level.key,
                        "rain": risk.rain_level.key,
                        "snow": risk.snow_level.key,
                        "drivers": risk.drivers,
                        "load_rule": risk.load_rule,
                    },
                }
            )
        miles, avg = weighted_summary(owned)
        stops = hos.stops_for_trip(route.total_drive_s, enabled=inp.hos_enabled)
        elapsed = hos.elapsed_seconds(route.total_drive_s, enabled=inp.hos_enabled)
        summaries.append(RouteRiskSummary(route_id, name, miles, avg, elapsed))
        built.append(
            {
                "id": route_id,
                "name": name,
                "via": labels[n],
                "provider": route.provider,
                "distance_mi": round(route.distance_m / METERS_PER_MILE, 1),
                "drive_s": round(route.total_drive_s),
                "elapsed_s": round(elapsed),
                "arrival": (inp.departure + timedelta(seconds=elapsed)).isoformat(),
                "geometry": _lonlat(simplify(route.coords, GEOMETRY_TOLERANCE_DEG)),
                "segments": _segments(route, bounds, levels),
                "checkpoints": checkpoints,
                "stops": [
                    {
                        "kind": s.kind,
                        "elapsed_s": round(s.elapsed_s),
                        "duration_s": s.duration_s,
                        "lon": round(p[1], 5),
                        "lat": round(p[0], 5),
                    }
                    for s in stops
                    for p in [
                        interpolate_along(
                            route.coords, route.cum_m, distance_at_drive_time(route, s.drive_s)
                        )[0]
                    ]
                ],
                "track": _track(route, stops, inp.hos_enabled),
                "summary": {
                    "miles_by_level": {lvl.key: round(m, 1) for lvl, m in miles.items()},
                    "avg_risk": round(avg, 3),
                    "max_level": max(levels).key,
                },
            }
        )

    ranking = rank(summaries)
    best = ranking[0]
    for position, s in enumerate(ranking):
        next(r for r in built if r["id"] == s.route_id)["rank"] = position + 1
    if best.miles_by_level[RiskLevel.NO_TRAVEL] > 0:
        warnings.append(
            "Every route crosses No-Travel conditions at the planned time. "
            "Consider delaying departure."
        )
    return {
        "departure": inp.departure.isoformat(),
        "load_lbs": inp.load_lbs,
        "interval_miles": inp.interval_miles,
        "hos_enabled": inp.hos_enabled,
        "origin": {"label": inp.origin_label, "lat": inp.origin[0], "lon": inp.origin[1]},
        "destination": {
            "label": inp.destination_label,
            "lat": inp.destination[0],
            "lon": inp.destination[1],
        },
        "routes": built,
        "recommendation": {
            "route_id": best.route_id,
            "ranking": [s.route_id for s in ranking],
            "reasons": [explain(best, other, ranking) for other in ranking[1:]],
        },
        "warnings": warnings,
    }
