"""Open-Meteo hourly forecasts for many points, with de-duplication and caching.

Units requested: mph for wind, inches for precipitation. Open-Meteo's hourly precipitation
values are the total for the *preceding* hour, so an hourly value is directly an in/hr rate
for that hour. Wind is instantaneous at the timestamp.
"""

from __future__ import annotations

import math
from collections.abc import Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from django.conf import settings
from django.core.cache import cache

from .geometry import LatLon
from .http import ProviderError, request_json

HOURLY_VARS = (
    "wind_speed_10m",
    "wind_gusts_10m",
    "rain",
    "showers",
    "snowfall",
    "temperature_2m",
    "weather_code",
)
SNAP_DEG = 0.05  # ~5 km; finer than the forecast models' native grid
BATCH_SIZE = 50
CACHE_TTL_S = 30 * 60
FORECAST_HORIZON = timedelta(days=15)


class WeatherUnavailable(ProviderError):
    pass


@dataclass(frozen=True)
class WeatherAt:
    wind_mph: float
    gust_mph: float
    rain_in_hr: float
    snow_in_hr: float
    temp_f: float
    weather_code: int


@dataclass(frozen=True)
class HourlyForecast:
    start: datetime  # UTC, on the hour; index 0
    wind_mph: list[float]
    gust_mph: list[float]
    rain_in: list[float]  # liquid precipitation (rain + showers) in the hour ending at index
    snow_in: list[float]
    temp_f: list[float]
    weather_code: list[int]

    def _hours(self, t: datetime) -> float:
        return (t - self.start).total_seconds() / 3600

    def at(self, t: datetime) -> WeatherAt:
        """Conditions a vehicle passing this point at time `t` experiences."""
        last = len(self.wind_mph) - 1
        h = min(max(self._hours(t), 0.0), float(last))
        lo, hi = math.floor(h), math.ceil(h)
        frac = h - lo

        def lerp(series: list[float]) -> float:
            return series[lo] + (series[hi] - series[lo]) * frac

        # Precipitation: the hourly bucket (hi-1, hi] that contains t.
        bucket = min(last, max(hi, 1 if last >= 1 else 0))
        return WeatherAt(
            wind_mph=lerp(self.wind_mph),
            gust_mph=lerp(self.gust_mph),
            rain_in_hr=self.rain_in[bucket],
            snow_in_hr=self.snow_in[bucket],
            temp_f=lerp(self.temp_f),
            weather_code=self.weather_code[bucket],
        )


def floor_hour(t: datetime) -> datetime:
    return t.astimezone(UTC).replace(minute=0, second=0, microsecond=0)


def ceil_hour(t: datetime) -> datetime:
    f = floor_hour(t)
    return f if f == t.astimezone(UTC) else f + timedelta(hours=1)


def snap(point: LatLon) -> LatLon:
    return (
        round(round(point[0] / SNAP_DEG) * SNAP_DEG, 4),
        round(round(point[1] / SNAP_DEG) * SNAP_DEG, 4),
    )


def _clean(values: list[float | None]) -> list[float]:
    return [float(v) if v is not None else 0.0 for v in values]


def _parse(payload: dict, start: datetime) -> HourlyForecast:
    h = payload["hourly"]
    rain = _clean(h["rain"])
    showers = _clean(h.get("showers") or [0.0] * len(rain))
    return HourlyForecast(
        start=start,
        wind_mph=_clean(h["wind_speed_10m"]),
        gust_mph=_clean(h["wind_gusts_10m"]),
        rain_in=[r + s for r, s in zip(rain, showers, strict=True)],
        snow_in=_clean(h["snowfall"]),
        temp_f=_clean(h["temperature_2m"]),
        weather_code=[int(v) if v is not None else 0 for v in h["weather_code"]],
    )


def _fetch_batch(points: Sequence[LatLon], start: datetime, end: datetime) -> list[HourlyForecast]:
    params = {
        "latitude": ",".join(f"{p[0]:.4f}" for p in points),
        "longitude": ",".join(f"{p[1]:.4f}" for p in points),
        "hourly": ",".join(HOURLY_VARS),
        "wind_speed_unit": "mph",
        "precipitation_unit": "inch",
        "temperature_unit": "fahrenheit",
        "timezone": "GMT",
        "start_hour": start.strftime("%Y-%m-%dT%H:%M"),
        "end_hour": end.strftime("%Y-%m-%dT%H:%M"),
    }
    if settings.OPEN_METEO_API_KEY:
        params["apikey"] = settings.OPEN_METEO_API_KEY
    try:
        data = request_json("open-meteo", "GET", settings.OPEN_METEO_URL, params=params)
    except ProviderError as exc:
        raise WeatherUnavailable("open-meteo", exc.user_message, status=exc.status) from exc
    items = data if isinstance(data, list) else [data]
    if len(items) != len(points):
        raise WeatherUnavailable("open-meteo", "forecast response did not match request")
    return [_parse(item, start) for item in items]


def fetch_hourly(points: Sequence[LatLon], start: datetime, end: datetime) -> list[HourlyForecast]:
    """Hourly forecasts covering [floor(start), ceil(end)] for each point (same order)."""
    start, end = floor_hour(start), ceil_hour(end)
    if end > datetime.now(UTC) + FORECAST_HORIZON:
        raise WeatherUnavailable(
            "open-meteo",
            "trip extends beyond the 15-day forecast window; choose an earlier departure",
        )
    window = f"{start:%Y%m%d%H}-{end:%Y%m%d%H}"
    snapped = [snap(p) for p in points]
    unique = list(dict.fromkeys(snapped))
    keys = {p: f"wx:{p[0]}:{p[1]}:{window}" for p in unique}
    cached = cache.get_many(list(keys.values()))
    found: dict[LatLon, HourlyForecast] = {p: cached[k] for p, k in keys.items() if k in cached}
    missing = [p for p in unique if p not in found]

    batches = [missing[i : i + BATCH_SIZE] for i in range(0, len(missing), BATCH_SIZE)]
    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(lambda b: _fetch_batch(b, start, end), batches))
    fresh: dict[str, HourlyForecast] = {}
    for batch, forecasts in zip(batches, results, strict=True):
        for p, fc in zip(batch, forecasts, strict=True):
            found[p] = fc
            fresh[keys[p]] = fc
    if fresh:
        cache.set_many(fresh, CACHE_TTL_S)
    return [found[p] for p in snapped]
