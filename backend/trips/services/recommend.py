"""Route summaries and the recommendation ranking.

Ranking, per the brief ("prefer, in order"):
    0. Fewest No-Travel miles   (implied: No Travel is strictly worse than Severe)
    1. Fewest Severe miles
    2. Fewest High miles
    3. Lowest average risk      (distance-weighted mean of level scores 0–4)
    4. Shortest travel time     (clock time including required breaks)

Miles are compared at whole-mile resolution and average risk within AVG_RISK_TOLERANCE, so
that sampling noise (e.g. 0.3 mi of difference) cannot outrank a real time saving.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass

from .risk import RiskLevel

AVG_RISK_TOLERANCE = 0.05


@dataclass(frozen=True)
class RouteRiskSummary:
    route_id: str
    name: str
    miles_by_level: dict[RiskLevel, float]
    avg_risk: float
    elapsed_s: float

    @property
    def total_miles(self) -> float:
        return sum(self.miles_by_level.values())


def weighted_summary(segments: Sequence[tuple[float, RiskLevel]]) -> tuple[dict, float]:
    """(miles_by_level, avg_risk) from (miles, level) segments."""
    miles = {lvl: 0.0 for lvl in RiskLevel}
    for length, level in segments:
        miles[level] += length
    total = sum(miles.values())
    avg = sum(int(lvl) * m for lvl, m in miles.items()) / total if total else 0.0
    return miles, avg


def _criteria(s: RouteRiskSummary) -> list[tuple[str, float, float]]:
    """(criterion, comparable value, raw value) in priority order."""
    m = s.miles_by_level
    return [
        ("no_travel_miles", round(m[RiskLevel.NO_TRAVEL]), m[RiskLevel.NO_TRAVEL]),
        ("severe_miles", round(m[RiskLevel.SEVERE]), m[RiskLevel.SEVERE]),
        ("high_miles", round(m[RiskLevel.HIGH]), m[RiskLevel.HIGH]),
        ("avg_risk", s.avg_risk, s.avg_risk),
        ("elapsed_s", s.elapsed_s, s.elapsed_s),
    ]


def compare(a: RouteRiskSummary, b: RouteRiskSummary) -> tuple[int, str | None]:
    """-1 if a is preferred, 1 if b is, 0 if tied. Also returns the deciding criterion."""
    for (name, va, _), (_, vb, _) in zip(_criteria(a), _criteria(b), strict=True):
        if name == "avg_risk":
            if abs(va - vb) <= AVG_RISK_TOLERANCE:
                continue
        elif va == vb:
            continue
        return (-1 if va < vb else 1), name
    return 0, None


def rank(summaries: Sequence[RouteRiskSummary]) -> list[RouteRiskSummary]:
    """Stable ranking using `compare` (insertion sort: n ≤ 3, and the comparison is not a
    strict weak ordering because of the average-risk tolerance)."""
    ordered: list[RouteRiskSummary] = []
    for s in summaries:
        pos = len(ordered)
        for i, other in enumerate(ordered):
            if compare(s, other)[0] < 0:
                pos = i
                break
        ordered.insert(pos, s)
    return ordered


def _fmt_duration(seconds: float) -> str:
    minutes = round(abs(seconds) / 60)
    h, m = divmod(minutes, 60)
    return f"{h}h {m:02d}m" if h else f"{m} min"


def explain(best: RouteRiskSummary, other: RouteRiskSummary) -> str:
    """One sentence on why `best` beats `other`, naming the deciding criterion."""
    _, criterion = compare(best, other)
    mb, mo = best.miles_by_level, other.miles_by_level
    if criterion == "no_travel_miles":
        return (
            f"Avoids {mo[RiskLevel.NO_TRAVEL] - mb[RiskLevel.NO_TRAVEL]:.0f} mi of No-Travel "
            f"conditions on {other.name}."
        )
    if criterion == "severe_miles":
        severe_b, severe_o = mb[RiskLevel.SEVERE], mo[RiskLevel.SEVERE]
        return f"{severe_b:.0f} Severe miles vs {severe_o:.0f} on {other.name}."
    if criterion == "high_miles":
        return (
            f"{mb[RiskLevel.HIGH]:.0f} High-risk miles vs {mo[RiskLevel.HIGH]:.0f} on {other.name}."
        )
    if criterion == "avg_risk":
        return (
            f"Same Severe/High exposure as {other.name} but lower average risk "
            f"({best.avg_risk:.2f} vs {other.avg_risk:.2f})."
        )
    if criterion == "elapsed_s":
        return (
            f"Comparable weather risk to {other.name} and "
            f"{_fmt_duration(other.elapsed_s - best.elapsed_s)} faster."
        )
    return f"Equivalent to {other.name} on every criterion."
