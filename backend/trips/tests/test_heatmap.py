import math
from datetime import UTC, datetime, timedelta

import pytest

from trips.services import heatmap
from trips.services.geometry import haversine_m
from trips.services.weather import HourlyForecast

ROUTE = [(40.0, -100.0 + k * 0.1) for k in range(41)]  # ~340 km due east along 40°N


def test_corridor_points_stay_within_the_corridor_and_under_the_cap():
    points, spacing = heatmap.corridor_grid([ROUTE])
    assert 0 < len(points) <= heatmap.MAX_POINTS
    assert spacing >= 0.15
    km_per_deg_lon = heatmap.KM_PER_DEG * math.cos(math.radians(40.0))
    half_width_m = max(50.0, 2.2 * spacing * km_per_deg_lon) * 1000
    for p in points:
        nearest = min(haversine_m(p, q) for q in ROUTE)
        assert nearest <= half_width_m * 1.01


def test_corridor_spacing_grows_until_the_point_cap_fits():
    dense, dense_spacing = heatmap.corridor_grid([ROUTE])
    sparse, sparse_spacing = heatmap.corridor_grid([ROUTE], max_points=40)
    assert len(sparse) <= 40
    assert sparse_spacing > dense_spacing
    # Spacing only ever grows in ×1.25 steps from 0.15°.
    steps = math.log(sparse_spacing / 0.15, 1.25)
    assert steps == pytest.approx(round(steps))
    assert len(dense) > len(sparse)


def constant_forecast(start, wind_mph, rain_in=0.0, snow_in=0.0):
    n = heatmap.HOURS + 2
    return HourlyForecast(
        start=start,
        wind_mph=[wind_mph] * n,
        gust_mph=[wind_mph + 10] * n,
        rain_in=[rain_in] * n,
        snow_in=[snow_in] * n,
        temp_f=[30.0] * n,
        weather_code=[0] * n,
    )


@pytest.fixture
def fake_forecasts(monkeypatch):
    seen = {}

    def fake_fetch(points, start, end):
        seen.update(points=points, start=start, end=end)
        return [constant_forecast(start, 50.0, rain_in=0.123, snow_in=0.0) for _ in points]

    monkeypatch.setattr(heatmap, "fetch_hourly", fake_fetch)
    return seen


def test_build_heatmap_returns_one_row_per_point_and_49_hourly_frames(fake_forecasts):
    departure = datetime(2026, 12, 12, 15, 40, tzinfo=UTC)
    result = heatmap.build_heatmap([ROUTE], departure, load_lbs=0)

    base = datetime(2026, 12, 12, 15, tzinfo=UTC)
    assert result["base_time"] == base.isoformat()
    assert fake_forecasts["start"] == base
    assert fake_forecasts["end"] == base + timedelta(hours=48)
    assert result["hours"] == 48

    n = len(fake_forecasts["points"])
    for key in ("risk", "wind_mph", "rain_in_hr", "snow_in_hr"):
        assert len(result[key]) == n
        assert all(len(row) == 49 for row in result[key])
    # Points go to the client as [lon, lat] for GeoJSON.
    lat, lon = fake_forecasts["points"][0]
    assert result["points"][0] == [lon, lat]
    assert result["wind_mph"][0][0] == 50
    assert result["rain_in_hr"][0][0] == 0.12


def test_build_heatmap_applies_the_load_rule(fake_forecasts):
    departure = datetime(2026, 12, 12, 15, tzinfo=UTC)
    light = heatmap.build_heatmap([ROUTE], departure, load_lbs=0)
    heavy = heatmap.build_heatmap([ROUTE], departure, load_lbs=35_000)
    # 50 mph wind is Severe (3) for an empty truck and No Travel (4) above 30,000 lb.
    assert int(light["risk"][0][0]) == 3
    assert int(heavy["risk"][0][0]) == 4
