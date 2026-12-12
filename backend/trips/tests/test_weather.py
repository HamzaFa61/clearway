from datetime import UTC, datetime, timedelta

import pytest

from trips.services import weather
from trips.services.weather import HourlyForecast

T0 = datetime(2026, 12, 12, 10, tzinfo=UTC)


def forecast(**overrides):
    base = {
        "start": T0,
        "wind_mph": [10.0, 20.0, 30.0],
        "gust_mph": [15.0, 25.0, 35.0],
        "rain_in": [0.0, 0.2, 0.6],
        "snow_in": [0.0, 0.0, 1.0],
        "temp_f": [30.0, 32.0, 34.0],
        "weather_code": [0, 61, 71],
    }
    base.update(overrides)
    return HourlyForecast(**base)


def test_wind_is_interpolated_between_hours():
    assert forecast().at(T0 + timedelta(minutes=30)).wind_mph == pytest.approx(15.0)


def test_precipitation_uses_the_hour_being_driven_through():
    fc = forecast()
    # 10:30 lies in the bucket (10:00, 11:00], reported at 11:00.
    assert fc.at(T0 + timedelta(minutes=30)).rain_in_hr == 0.2
    assert fc.at(T0 + timedelta(minutes=90)).rain_in_hr == 0.6
    assert fc.at(T0 + timedelta(minutes=90)).snow_in_hr == 1.0


def test_times_outside_the_window_are_clamped():
    fc = forecast()
    assert fc.at(T0 - timedelta(hours=3)).wind_mph == 10.0
    assert fc.at(T0 + timedelta(hours=9)).wind_mph == 30.0


def test_fetch_dedupes_snapped_points_and_caches(monkeypatch):
    calls = []

    def fake_request(provider, method, url, params, **_):
        lats = params["latitude"].split(",")
        calls.append(len(lats))
        hourly = {
            "rain": [0.1, 0.1],
            "showers": [0.05, None],
            "snowfall": [0, 0],
            "wind_speed_10m": [5, 6],
            "wind_gusts_10m": [9, 9],
            "temperature_2m": [40, 41],
            "weather_code": [61, 61],
        }
        return [{"hourly": hourly} for _ in lats]

    monkeypatch.setattr(weather, "request_json", fake_request)
    start = datetime.now(UTC) + timedelta(hours=1)
    # The first two points snap to the same 0.05° cell.
    pts = [(40.001, -100.001), (40.004, -100.002), (41.0, -101.0)]
    out = weather.fetch_hourly(pts, start, start + timedelta(hours=1))
    assert calls == [2]
    assert out[0] is out[1]
    assert out[0].rain_in == [pytest.approx(0.15), pytest.approx(0.1)]  # rain + showers

    weather.fetch_hourly(pts, start, start + timedelta(hours=1))
    assert calls == [2]  # served from cache


def test_rejects_trips_beyond_forecast_horizon():
    start = datetime.now(UTC) + timedelta(days=14)
    with pytest.raises(weather.WeatherUnavailable):
        weather.fetch_hourly([(40, -100)], start, start + timedelta(days=2))
