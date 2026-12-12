from trips.services.recommend import RouteRiskSummary, rank, weighted_summary
from trips.services.recommend import explain as explain_in
from trips.services.risk import RiskLevel

L, M, H, S, N = (
    RiskLevel.LOW,
    RiskLevel.MODERATE,
    RiskLevel.HIGH,
    RiskLevel.SEVERE,
    RiskLevel.NO_TRAVEL,
)


def summary(rid, *, n=0.0, s=0.0, h=0.0, m=0.0, low=500.0, hours=10.0):
    miles, avg = weighted_summary([(n, N), (s, S), (h, H), (m, M), (low, L)])
    return RouteRiskSummary(rid, f"Route {rid}", miles, avg, hours * 3600)


def explain(best, other):
    """Why `best` beats `other` when they are the only two routes."""
    return explain_in(best, other, [best, other])


def ids(routes):
    return [r.route_id for r in rank(routes)]


def test_weighted_summary():
    miles, avg = weighted_summary([(10, H), (30, L)])
    assert miles[H] == 10 and miles[L] == 30
    assert avg == (2 * 10) / 40


def test_fewest_severe_miles_beats_faster_route():
    fast = summary("A", s=20, hours=8)
    slow = summary("B", s=0, h=50, hours=12)
    assert ids([fast, slow]) == ["B", "A"]


def test_no_travel_is_worse_than_any_amount_of_severe():
    assert ids([summary("A", n=5), summary("B", s=300)]) == ["B", "A"]


def test_high_miles_break_severe_tie():
    assert ids([summary("A", s=10, h=40), summary("B", s=10, h=5)]) == ["B", "A"]


def test_average_risk_breaks_tie_then_time():
    a = summary("A", m=200, hours=9)
    b = summary("B", m=20, hours=10)
    assert ids([a, b]) == ["B", "A"]
    # Within tolerance on average risk → the faster route wins.
    c = summary("C", m=21, hours=9.5)
    assert ids([b, c]) == ["C", "B"]


def test_sub_mile_differences_do_not_override_time():
    a = summary("A", s=10.2, hours=9)
    b = summary("B", s=9.9, hours=11)
    assert ids([a, b]) == ["A", "B"]


def test_explain_names_deciding_criterion():
    best, other = summary("B", s=0), summary("A", s=42)
    assert explain(best, other) == "0 Severe miles vs 42 on Route A."
    assert "faster" in explain(summary("A", hours=9), summary("B", hours=10))


def test_total_miles_sums_every_level():
    assert summary("A", s=10, h=20, m=30, low=40).total_miles == 100


def test_weighted_summary_of_nothing_is_zero_risk():
    miles, avg = weighted_summary([])
    assert avg == 0.0
    assert sum(miles.values()) == 0.0


def test_explain_covers_every_criterion():
    assert explain(summary("B"), summary("A", n=12)) == (
        "Avoids 12 mi of No-Travel conditions on Route A."
    )
    assert explain(summary("B", s=5, h=3), summary("A", s=5, h=40)) == (
        "3 High-risk miles vs 40 on Route A."
    )
    assert explain(summary("B", m=20), summary("A", m=200)) == (
        "Same Severe/High exposure as Route A but lower average risk (0.04 vs 0.29)."
    )


def test_explain_formats_time_savings():
    assert explain(summary("B", hours=10), summary("A", hours=10.8)) == (
        "Comparable weather risk to Route A and 48 min faster."
    )
    assert explain(summary("B", hours=10), summary("A", hours=12.25)) == (
        "Comparable weather risk to Route A and 2h 15m faster."
    )


def test_identical_routes_tie_and_keep_their_order():
    a, b = summary("A"), summary("B")
    assert ids([a, b]) == ["A", "B"]
    assert explain(a, b) == "Equivalent to Route B on every criterion."


def raw(rid, avg, hours, high=0.0):
    """A route set by its average risk directly, with no Severe miles."""
    miles = {lvl: 0.0 for lvl in RiskLevel}
    miles[L] = 800.0
    miles[H] = high
    return RouteRiskSummary(rid, f"Route {rid}", miles, avg, hours * 3600)


# The live Minneapolis → Billings case that exposed the order-dependent ranking:
# A beat B on time, B beat C on time, C beat A on average risk.
LIVE = [raw("A", 0.060, 12.66), raw("B", 0.031, 13.58), raw("C", 0.000, 14.38)]


def test_ranking_does_not_depend_on_input_order():
    from itertools import permutations

    for order in permutations(LIVE):
        assert ids(list(order)) == ["B", "C", "A"]


def test_routes_close_to_the_safest_compete_on_time():
    ranking = rank(LIVE)
    best = ranking[0]
    reasons = {o.route_id: explain_in(best, o, ranking) for o in ranking[1:]}
    assert reasons == {
        "C": "Comparable weather risk to Route C and 48 min faster.",
        "A": "Same Severe/High exposure as Route A but lower average risk (0.03 vs 0.06).",
    }


def test_tolerance_is_measured_from_the_safest_route():
    # C is within 0.05 of B but not of the safest route A, so the fastest route ranks last.
    routes = [raw("A", 0.00, 12), raw("B", 0.04, 10), raw("C", 0.08, 9)]
    assert ids(routes) == ["B", "A", "C"]
    # The routes left over are compared the same way among themselves.
    assert ids([raw("A", 0.00, 12), raw("B", 0.07, 10), raw("C", 0.11, 9)]) == ["A", "C", "B"]


def test_tolerance_only_applies_among_routes_with_the_same_miles():
    # C has more High miles, so it ranks last and its low average risk must not set the band
    # for A and B. Measured from A, B is within 0.05 and faster, so B wins.
    routes = [raw("A", 0.04, 12), raw("B", 0.08, 10), raw("C", 0.00, 9, high=5)]
    assert ids(routes) == ["B", "A", "C"]


def test_explain_refuses_to_describe_a_worse_route_as_better():
    import pytest

    ranking = rank(LIVE)
    with pytest.raises(ValueError):
        explain_in(ranking[-1], ranking[0], ranking)
