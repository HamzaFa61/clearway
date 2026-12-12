from datetime import UTC, datetime, timedelta

import pytest

from trips.services import planner
from trips.services.geometry import METERS_PER_MILE, cumulative_distances
from trips.services.routing import Route
from trips.services.weather import HourlyForecast

MI = METERS_PER_MILE
DEPART = datetime.now(UTC).replace(minute=0, second=0, microsecond=0) + timedelta(hours=2)


def straight_route(lat: float, miles: float, mph: float, roads: dict[str, float]) -> Route:
    """East-west line at `lat` with constant speed."""
    n = 200
    deg_per_mile = 1 / 69.0 / 0.766  # ≈ lon degrees per mile at 40°N
    coords = [(lat, -100 + deg_per_mile * miles * k / n) for k in range(n + 1)]
    cum = cumulative_distances(coords)
    times = [d / (mph * MI / 3600) for d in cum]
    return Route(coords, cum, times, roads, "valhalla")


def test_checkpoint_distances():
    assert planner.checkpoint_distances(100 * MI, 25 * MI) == pytest.approx(
        [0, 25 * MI, 50 * MI, 75 * MI, 100 * MI]
    )
    # A 3-mile tail after the last 25-mile mark is absorbed into the destination checkpoint.
    marks = planner.checkpoint_distances(78 * MI, 25 * MI)
    assert marks == pytest.approx([0, 25 * MI, 50 * MI, 78 * MI])


def test_ownership_bounds_cover_route_exactly():
    bounds = planner.ownership_bounds([0, 10, 20, 26])
    assert bounds == [(0, 5), (5, 15), (15, 23), (23, 26)]
    assert sum(e - s for s, e in bounds) == 26


def test_checkpoint_etas_follow_speed_and_hos():
    route = straight_route(40, 700, 50, {"I 1": 700 * MI})
    cps = planner.build_checkpoints(route, 50, hos_enabled=True)
    assert cps[1].distance_m == pytest.approx(50 * MI)
    assert cps[1].elapsed_s == pytest.approx(3600, rel=1e-3)
    # 600 mi at 50 mph = 12 h driving → after the 11-h shift a 10-h rest and the 30-min break
    twelve = next(cp for cp in cps if abs(cp.distance_m - 600 * MI) < 1)
    assert twelve.elapsed_s == pytest.approx((12 + 10.5) * 3600, rel=1e-3)


def test_plan_recommends_safer_route_over_faster_one(monkeypatch):
    fast = straight_route(40, 300, 60, {"I 80": 300 * MI})
    slow = straight_route(42, 320, 55, {"US 20": 320 * MI})
    monkeypatch.setattr(planner, "fetch_routes", lambda *a: ([fast, slow], []))

    def fake_hourly(points, start, end):
        hours = int((end - start).total_seconds() // 3600) + 2
        out = []
        for lat, _ in points:
            windy = lat < 41  # the fast route at 40°N is in a wind storm
            out.append(
                HourlyForecast(
                    start=start.replace(minute=0, second=0, microsecond=0),
                    wind_mph=[48.0 if windy else 10.0] * hours,
                    gust_mph=[60.0 if windy else 15.0] * hours,
                    rain_in=[0.0] * hours,
                    snow_in=[0.0] * hours,
                    temp_f=[40.0] * hours,
                    weather_code=[0] * hours,
                )
            )
        return out

    monkeypatch.setattr(planner, "fetch_hourly", fake_hourly)
    result = planner.plan_trip(
        planner.PlanInput(
            origin=(40, -100),
            destination=(40, -94),
            origin_label="A",
            destination_label="B",
            departure=DEPART,
            load_lbs=20_000,
            interval_miles=25,
        )
    )
    a, b = result["routes"]
    assert a["summary"]["miles_by_level"]["severe"] == pytest.approx(a["distance_mi"], abs=0.2)
    assert b["summary"]["miles_by_level"]["low"] == pytest.approx(b["distance_mi"], abs=0.2)
    assert result["recommendation"]["route_id"] == "B"
    assert result["recommendation"]["reasons"] == [
        f"0 Severe miles vs {a['distance_mi']:.0f} on Route A."
    ]
    assert b["rank"] == 1 and a["rank"] == 2
    assert a["checkpoints"][3]["risk"]["level"] == "severe"
    assert a["segments"][0]["level"] == "severe"
    # Track timestamps are monotonic so the client can binary-search it.
    times = [t for t, _, _ in a["track"]]
    assert times == sorted(times)
