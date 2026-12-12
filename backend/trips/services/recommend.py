"""Route summaries and the recommendation ranking.

Ranking, per the brief ("prefer, in order"):
    0. Fewest No-Travel miles   (implied: No Travel is strictly worse than Severe)
    1. Fewest Severe miles
    2. Fewest High miles
    3. Lowest average risk      (distance-weighted mean of level scores 0–4)
    4. Shortest travel time     (clock time including required breaks)

Miles are compared at whole-mile resolution. Among routes with the same miles, every route
within AVG_RISK_TOLERANCE of the safest one counts as equally safe, so sampling noise in the
average cannot outrank a real time saving. The tolerance is measured from the safest route,
not between pairs, which keeps the ranking a proper sort: it never depends on input order.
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


CRITERIA = ("no_travel_miles", "severe_miles", "high_miles", "avg_risk", "elapsed_s")
RankKey = tuple[int, int, int, int, float]


def _miles_key(s: RouteRiskSummary) -> tuple[int, int, int]:
    m = s.miles_by_level
    return round(m[RiskLevel.NO_TRAVEL]), round(m[RiskLevel.SEVERE]), round(m[RiskLevel.HIGH])


def _rank_keys(summaries: Sequence[RouteRiskSummary]) -> list[RankKey]:
    """Sort key per route, in input order: (miles..., risk band, travel time).

    Within each group of routes with the same miles, band 0 holds every route within
    AVG_RISK_TOLERANCE of the group's safest; band 1 repeats that for the routes left over,
    and so on.
    """
    bands: list[int] = [0] * len(summaries)
    groups: dict[tuple[int, int, int], list[int]] = {}
    for i, s in enumerate(summaries):
        groups.setdefault(_miles_key(s), []).append(i)
    for members in groups.values():
        members.sort(key=lambda i: summaries[i].avg_risk)
        band, floor = 0, summaries[members[0]].avg_risk
        for i in members:
            if summaries[i].avg_risk > floor + AVG_RISK_TOLERANCE:
                band, floor = band + 1, summaries[i].avg_risk
            bands[i] = band
    return [(*_miles_key(s), bands[i], s.elapsed_s) for i, s in enumerate(summaries)]


def rank(summaries: Sequence[RouteRiskSummary]) -> list[RouteRiskSummary]:
    """Routes best first. Exact ties keep their input order."""
    keys = _rank_keys(summaries)
    order = sorted(range(len(summaries)), key=lambda i: keys[i])
    return [summaries[i] for i in order]


def _fmt_duration(seconds: float) -> str:
    minutes = round(abs(seconds) / 60)
    h, m = divmod(minutes, 60)
    return f"{h}h {m:02d}m" if h else f"{m} min"


def explain(
    best: RouteRiskSummary, other: RouteRiskSummary, field: Sequence[RouteRiskSummary]
) -> str:
    """One sentence on why `best` beats `other`, naming the deciding criterion.

    `field` is every route that was ranked, because a route's risk band depends on the
    safest route in its group, not just on the two being compared.
    """
    keys = _rank_keys(field)
    position = {id(s): i for i, s in enumerate(field)}
    key_best, key_other = keys[position[id(best)]], keys[position[id(other)]]
    if key_best > key_other:
        raise ValueError(f"{best.name} does not rank above {other.name}")
    criterion = next(
        (name for name, a, b in zip(CRITERIA, key_best, key_other, strict=True) if a != b),
        None,
    )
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
