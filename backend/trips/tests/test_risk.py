import math

import pytest

from trips.services.risk import (
    RAIN,
    SNOW,
    WIND,
    RiskLevel,
    WeatherSample,
    assess,
    risk_index,
    wind_level_for_load,
)

L, M, H, S, N = (
    RiskLevel.LOW,
    RiskLevel.MODERATE,
    RiskLevel.HIGH,
    RiskLevel.SEVERE,
    RiskLevel.NO_TRAVEL,
)


@pytest.mark.parametrize(
    ("mph", "level"),
    [
        (0, L),
        (24.9, L),
        (25, M),
        (34.9, M),
        (35, H),
        (44.9, H),
        (45, S),
        (54.9, S),
        (55, N),
        (80, N),
    ],
)
def test_wind_bands(mph, level):
    assert WIND.level(mph) is level


@pytest.mark.parametrize(
    ("rate", "level"),
    [
        (0, L),
        (0.099, L),
        (0.10, M),
        (0.249, M),
        (0.25, H),
        (0.499, H),
        (0.50, S),
        (1.00, S),
        (1.01, N),
    ],
)
def test_rain_bands(rate, level):
    assert RAIN.level(rate) is level


@pytest.mark.parametrize(
    ("rate", "level"),
    [(0, L), (0.49, L), (0.5, M), (0.99, M), (1.0, H), (1.99, H), (2.0, S), (3.0, S), (3.01, N)],
)
def test_snow_bands(rate, level):
    assert SNOW.level(rate) is level


@pytest.mark.parametrize(
    ("mph", "load", "level", "rule"),
    [
        (55, 0, N, False),  # ≥55 → No Travel for any load
        (50, 30_000, S, False),  # exactly 30,000 is not "over 30,000"
        (50, 30_001, N, True),
        (45, 45_000, N, True),
        (40, 40_000, H, False),
        (40, 40_001, S, True),
        (35, 79_000, S, True),
        (34, 79_000, M, False),  # load rules only touch the 35–54 mph bands
    ],
)
def test_load_rules(mph, load, level, rule):
    got, applied = wind_level_for_load(mph, load)
    assert got is level
    assert (applied is not None) is rule


def test_overall_level_is_worst_factor_and_names_drivers():
    result = assess(WeatherSample(wind_mph=28, rain_in_hr=0.3, snow_in_hr=0.0), load_lbs=10_000)
    assert result.level is H
    assert result.wind_level is M
    assert result.drivers == ["Rain 0.30 in/h"]


def test_tied_factors_are_all_reported():
    result = assess(WeatherSample(wind_mph=36, rain_in_hr=0.3, snow_in_hr=1.2), load_lbs=0)
    assert result.level is H
    assert len(result.drivers) == 3


def test_load_rule_reported_when_it_decides_the_level():
    result = assess(WeatherSample(wind_mph=47, rain_in_hr=0, snow_in_hr=0), load_lbs=35_000)
    assert result.level is N
    assert result.load_rule and "30,000" in result.load_rule


def test_calm_weather_is_low_with_no_drivers():
    result = assess(WeatherSample(5, 0, 0), 20_000)
    assert result.level is L
    assert result.drivers == []


@pytest.mark.parametrize("load", [0, 35_000, 45_000])
def test_heat_index_always_agrees_with_level(load):
    """floor(index) must equal the discrete level so map colours match checkpoint badges."""
    for wind in range(0, 70, 1):
        for rain in (0, 0.05, 0.1, 0.2, 0.25, 0.6, 1.0, 1.2):
            for snow in (0, 0.4, 0.5, 1.5, 2.5, 3.0, 3.5):
                sample = WeatherSample(wind, rain, snow)
                assert math.floor(risk_index(sample, load)) == assess(sample, load).level
