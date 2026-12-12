from datetime import UTC, datetime, timedelta

import pytest
from rest_framework.test import APIClient

from trips import views
from trips.services.http import ProviderError


@pytest.fixture
def client():
    return APIClient()


def body(**overrides):
    data = {
        "origin": {"label": "Chicago", "lat": 41.88, "lon": -87.63},
        "destination": {"label": "Denver", "lat": 39.74, "lon": -104.99},
        "departure": (datetime.now(UTC) + timedelta(hours=1)).isoformat(),
        "load_lbs": 42000,
        "interval_miles": 25,
    }
    data.update(overrides)
    return data


def test_health(client):
    assert client.get("/api/health").json() == {"status": "ok"}


def test_plan_passes_validated_input_to_planner(client, monkeypatch):
    seen = {}

    def fake_plan(inp):
        seen["inp"] = inp
        return {"routes": []}

    monkeypatch.setattr(views, "plan_trip", fake_plan)
    resp = client.post("/api/plan", body(), format="json")
    assert resp.status_code == 200
    assert seen["inp"].interval_miles == 25
    assert seen["inp"].hos_enabled is False  # HOS breaks are opt-in
    assert seen["inp"].origin == (41.88, -87.63)


def test_plan_passes_hos_through_when_requested(client, monkeypatch):
    seen = {}

    def fake_plan(inp):
        seen["inp"] = inp
        return {"routes": []}

    monkeypatch.setattr(views, "plan_trip", fake_plan)
    assert client.post("/api/plan", body(hos=True), format="json").status_code == 200
    assert seen["inp"].hos_enabled is True


@pytest.mark.parametrize(
    ("override", "field"),
    [
        ({"interval_miles": 15}, "interval_miles"),
        ({"load_lbs": -1}, "load_lbs"),
        ({"load_lbs": 120_000}, "load_lbs"),
        ({"departure": "2020-01-01T00:00:00Z"}, "departure"),
        ({"departure": (datetime.now(UTC) + timedelta(days=30)).isoformat()}, "departure"),
        ({"destination": {"label": "Same", "lat": 41.88, "lon": -87.63}}, "destination"),
    ],
)
def test_plan_validation(client, override, field):
    resp = client.post("/api/plan", body(**override), format="json")
    assert resp.status_code == 400
    assert field in resp.json()


def test_provider_errors_map_to_gateway_status(client, monkeypatch):
    def rate_limited(_):
        raise ProviderError("open-meteo", "rate limited, try again shortly", status=429)

    monkeypatch.setattr(views, "plan_trip", rate_limited)
    resp = client.post("/api/plan", body(), format="json")
    assert resp.status_code == 503
    assert "rate limited" in resp.json()["error"]


def test_geocode_requires_query(client):
    assert client.get("/api/geocode?q=a").status_code == 400


def test_heatmap_validates_coordinates(client):
    resp = client.post(
        "/api/heatmap",
        {
            "routes": [[[200, 10], [10, 10]]],
            "departure": datetime.now(UTC).isoformat(),
            "load_lbs": 0,
        },
        format="json",
    )
    assert resp.status_code == 400


def test_plan_without_a_route_is_unprocessable(client, monkeypatch):
    def no_route(_):
        raise views.NoRouteError("Could not find a drivable route: No path could be found")

    monkeypatch.setattr(views, "plan_trip", no_route)
    resp = client.post("/api/plan", body(), format="json")
    assert resp.status_code == 422
    assert resp.json() == {"error": "Could not find a drivable route: No path could be found"}


def test_provider_outage_is_a_bad_gateway(client, monkeypatch):
    def down(_):
        raise ProviderError("valhalla", "service unreachable")

    monkeypatch.setattr(views, "plan_trip", down)
    resp = client.post("/api/plan", body(), format="json")
    assert resp.status_code == 502
    assert resp.json() == {"error": "Valhalla — service unreachable", "provider": "valhalla"}


def test_geocode_returns_results(client, monkeypatch):
    seen = {}

    def fake_search(q, limit):
        seen.update(q=q, limit=limit)
        return [{"name": "Denver", "detail": "Colorado", "lat": 39.74, "lon": -104.99}]

    monkeypatch.setattr(views.geocoding, "search", fake_search)
    resp = client.get("/api/geocode?q=Denver&limit=3")
    assert resp.status_code == 200
    assert resp.json()["results"][0]["name"] == "Denver"
    assert seen == {"q": "Denver", "limit": 3}


def test_geocode_provider_failure_is_a_bad_gateway(client, monkeypatch):
    def down(*_):
        raise ProviderError("photon", "service unreachable")

    monkeypatch.setattr(views.geocoding, "search", down)
    resp = client.get("/api/geocode?q=Denver")
    assert resp.status_code == 502
    assert resp.json()["provider"] == "photon"


def test_heatmap_converts_lon_lat_to_lat_lon(client, monkeypatch):
    seen = {}

    def fake_build(lines, departure, load_lbs):
        seen.update(lines=lines, load_lbs=load_lbs)
        return {"hours": 48}

    monkeypatch.setattr(views, "build_heatmap", fake_build)
    resp = client.post(
        "/api/heatmap",
        {
            "routes": [[[-100.0, 40.0], [-99.0, 41.0]]],
            "departure": datetime.now(UTC).isoformat(),
            "load_lbs": 42000,
        },
        format="json",
    )
    assert resp.status_code == 200
    assert seen["lines"] == [[(40.0, -100.0), (41.0, -99.0)]]
    assert seen["load_lbs"] == 42000


def test_heatmap_rate_limit_is_service_unavailable(client, monkeypatch):
    def limited(*_):
        raise ProviderError("open-meteo", "rate limited, try again shortly", status=429)

    monkeypatch.setattr(views, "build_heatmap", limited)
    resp = client.post(
        "/api/heatmap",
        {
            "routes": [[[-100.0, 40.0], [-99.0, 41.0]]],
            "departure": datetime.now(UTC).isoformat(),
            "load_lbs": 0,
        },
        format="json",
    )
    assert resp.status_code == 503
