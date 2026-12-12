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
    assert seen["inp"].hos_enabled is True
    assert seen["inp"].origin == (41.88, -87.63)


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
