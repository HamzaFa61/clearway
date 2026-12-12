"""Weather heatmap over the trip corridor for hours 0–48 after departure.

Grid points are laid out so they are evenly spaced *on screen* in Web Mercator (longitude
step `s`, latitude step `s·cos(lat)`), which lets the client use one heatmap radius for the
whole grid. Only points within the corridor half-width of any route are kept.
"""

from __future__ import annotations

import math
from collections.abc import Sequence
from datetime import datetime, timedelta

from .geometry import LatLon, PointIndex, cumulative_distances, resample
from .risk import WeatherSample, risk_index
from .weather import fetch_hourly, floor_hour

HOURS = 48
MAX_POINTS = 450
KM_PER_DEG = 111.32


def corridor_grid(
    routes: Sequence[Sequence[LatLon]], max_points: int = MAX_POINTS
) -> tuple[list[LatLon], float]:
    """Corridor sample points and the longitude spacing (degrees) used."""
    samples = [p for line in routes for p in resample(line, cumulative_distances(line), 5000.0)]
    lats = [p[0] for p in samples]
    lons = [p[1] for p in samples]
    spacing = 0.15
    while True:
        half_width_km = max(
            50.0, 2.2 * spacing * KM_PER_DEG * math.cos(math.radians(sum(lats) / len(lats)))
        )
        margin = half_width_km / KM_PER_DEG
        index = PointIndex(samples, cell_deg=margin)
        points: list[LatLon] = []
        lat = min(lats) - margin
        while lat <= max(lats) + margin:
            lon = math.floor((min(lons) - margin * 2) / spacing) * spacing
            while lon <= max(lons) + margin * 2:
                if index.nearest_within((lat, lon), half_width_km * 1000):
                    points.append((round(lat, 4), round(lon, 4)))
                lon += spacing
            lat += spacing * math.cos(math.radians(lat))
        if len(points) <= max_points:
            return points, spacing
        spacing *= 1.25


def build_heatmap(routes: Sequence[Sequence[LatLon]], departure: datetime, load_lbs: float) -> dict:
    points, spacing = corridor_grid(routes)
    base = floor_hour(departure)
    forecasts = fetch_hourly(points, base, base + timedelta(hours=HOURS))
    risk, wind, rain, snow = [], [], [], []
    for fc in forecasts:
        r_row, w_row, p_row, s_row = [], [], [], []
        for h in range(HOURS + 1):
            wx = fc.at(base + timedelta(hours=h))
            r_row.append(
                round(
                    risk_index(WeatherSample(wx.wind_mph, wx.rain_in_hr, wx.snow_in_hr), load_lbs),
                    2,
                )
            )
            w_row.append(round(wx.wind_mph))
            p_row.append(round(wx.rain_in_hr, 2))
            s_row.append(round(wx.snow_in_hr, 2))
        risk.append(r_row)
        wind.append(w_row)
        rain.append(p_row)
        snow.append(s_row)
    return {
        "base_time": base.isoformat(),
        "hours": HOURS,
        "spacing_deg": round(spacing, 5),
        "points": [[lon, lat] for lat, lon in points],
        "risk": risk,
        "wind_mph": wind,
        "rain_in_hr": rain,
        "snow_in_hr": snow,
    }
