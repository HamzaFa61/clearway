"""Weather risk classification — a direct encoding of the assessment's rule tables.

Thresholds (per checkpoint):

    Condition | Low       | Moderate  | High      | Severe    | No Travel
    Wind      | <25 mph   | 25–34     | 35–44     | 45–54     | ≥55 mph
    Rain      | <0.10 in/h| 0.10–0.25 | 0.25–0.50 | 0.50–1.00 | >1.00
    Snow      | <0.5 in/h | 0.5–1.0   | 1.0–2.0   | 2.0–3.0   | >3.0

Band edges are lower-bound inclusive (e.g. exactly 0.25 in/h rain is High) except the
No Travel edge for rain/snow, which the table states as strictly greater (">1.00").

Load rules (applied to wind only):
    ≥55 mph               → No Travel for any load
    45–54 mph + >30,000 lb → No Travel
    35–44 mph + >40,000 lb → Severe
"""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import IntEnum


class RiskLevel(IntEnum):
    LOW = 0
    MODERATE = 1
    HIGH = 2
    SEVERE = 3
    NO_TRAVEL = 4

    @property
    def label(self) -> str:
        return _LABELS[self]

    @property
    def key(self) -> str:
        return self.name.lower()


_LABELS = {
    RiskLevel.LOW: "Low",
    RiskLevel.MODERATE: "Moderate",
    RiskLevel.HIGH: "High",
    RiskLevel.SEVERE: "Severe",
    RiskLevel.NO_TRAVEL: "No Travel",
}


@dataclass(frozen=True)
class Thresholds:
    """Lower bounds of the Moderate, High, Severe and No Travel bands."""

    moderate: float
    high: float
    severe: float
    no_travel: float
    no_travel_inclusive: bool
    # Value where the continuous heat index starts rising out of zero within the Low band.
    visual_floor: float
    unit: str

    def level(self, value: float) -> RiskLevel:
        if value > self.no_travel or (self.no_travel_inclusive and value >= self.no_travel):
            return RiskLevel.NO_TRAVEL
        if value >= self.severe:
            return RiskLevel.SEVERE
        if value >= self.high:
            return RiskLevel.HIGH
        if value >= self.moderate:
            return RiskLevel.MODERATE
        return RiskLevel.LOW

    def index(self, value: float) -> float:
        """Continuous 0–4 index whose integer part always equals `level(value)`."""
        level = self.level(value)
        if level is RiskLevel.NO_TRAVEL:
            return 4.0
        bounds = (self.visual_floor, self.moderate, self.high, self.severe, self.no_travel)
        lo, hi = bounds[level], bounds[level + 1]
        frac = 0.0 if hi <= lo else (value - lo) / (hi - lo)
        return level + min(0.999, max(0.0, frac))


WIND = Thresholds(25, 35, 45, 55, no_travel_inclusive=True, visual_floor=10, unit="mph")
RAIN = Thresholds(0.10, 0.25, 0.50, 1.00, no_travel_inclusive=False, visual_floor=0.0, unit="in/h")
SNOW = Thresholds(0.5, 1.0, 2.0, 3.0, no_travel_inclusive=False, visual_floor=0.0, unit="in/h")

HEAVY_LOAD_NO_TRAVEL_LBS = 30_000  # with 45–54 mph wind
HEAVY_LOAD_SEVERE_LBS = 40_000  # with 35–44 mph wind


@dataclass(frozen=True)
class WeatherSample:
    wind_mph: float
    rain_in_hr: float
    snow_in_hr: float


@dataclass(frozen=True)
class RiskAssessment:
    level: RiskLevel
    wind_level: RiskLevel
    rain_level: RiskLevel
    snow_level: RiskLevel
    load_rule: str | None = None
    drivers: list[str] = field(default_factory=list)


def wind_level_for_load(wind_mph: float, load_lbs: float) -> tuple[RiskLevel, str | None]:
    """Wind level after the load rules. Returns (level, description of rule applied)."""
    base = WIND.level(wind_mph)
    if base is RiskLevel.SEVERE and load_lbs > HEAVY_LOAD_NO_TRAVEL_LBS:
        return RiskLevel.NO_TRAVEL, "45–54 mph wind with load over 30,000 lb → No Travel"
    if base is RiskLevel.HIGH and load_lbs > HEAVY_LOAD_SEVERE_LBS:
        return RiskLevel.SEVERE, "35–44 mph wind with load over 40,000 lb → Severe"
    return base, None


def assess(sample: WeatherSample, load_lbs: float) -> RiskAssessment:
    wind, load_rule = wind_level_for_load(sample.wind_mph, load_lbs)
    rain = RAIN.level(sample.rain_in_hr)
    snow = SNOW.level(sample.snow_in_hr)
    level = max(wind, rain, snow)

    drivers: list[str] = []
    if level > RiskLevel.LOW:
        if wind == level:
            drivers.append(f"Wind {sample.wind_mph:.0f} mph")
        if rain == level:
            drivers.append(f"Rain {sample.rain_in_hr:.2f} in/h")
        if snow == level:
            drivers.append(f"Snow {sample.snow_in_hr:.2f} in/h")
    return RiskAssessment(level, wind, rain, snow, load_rule if wind == level else None, drivers)


def risk_index(sample: WeatherSample, load_lbs: float) -> float:
    """Continuous 0–4 hazard index for the heatmap, consistent with `assess`.

    floor(risk_index) == assess(...).level for every input, so the map colour and the
    checkpoint badge always agree.
    """
    wind_level, _ = wind_level_for_load(sample.wind_mph, load_lbs)
    wind_idx = WIND.index(sample.wind_mph)
    if wind_level > WIND.level(sample.wind_mph):
        wind_idx = float(wind_level) if wind_level is RiskLevel.NO_TRAVEL else wind_level + 0.5
    return max(wind_idx, RAIN.index(sample.rain_in_hr), SNOW.index(sample.snow_in_hr))
