import pytest

from trips.services import geometry as g


def test_haversine_known_distance():
    # Chicago → Denver great-circle ≈ 1,475 km
    d = g.haversine_m((41.8781, -87.6298), (39.7392, -104.9903))
    assert d == pytest.approx(1_475_000, rel=0.01)


def test_decode_polyline_precision_5_reference():
    # Reference example from Google's polyline algorithm documentation.
    coords = g.decode_polyline("_p~iF~ps|U_ulLnnqC_mqNvxq`@", precision=5)
    assert coords == [(38.5, -120.2), (40.7, -120.95), (43.252, -126.453)]


def test_interpolate_and_slice():
    line = [(0.0, 0.0), (0.0, 1.0), (0.0, 2.0)]
    cum = g.cumulative_distances(line)
    point, seg, frac = g.interpolate_along(line, cum, cum[-1] * 0.75)
    assert point == pytest.approx((0.0, 1.5))
    assert (seg, frac) == (1, pytest.approx(0.5))
    piece = g.slice_line(line, cum, cum[-1] * 0.25, cum[-1] * 0.75)
    assert piece[0] == pytest.approx((0.0, 0.5))
    assert piece[1] == (0.0, 1.0)
    assert piece[-1] == pytest.approx((0.0, 1.5))


def test_interpolate_clamps_to_ends():
    line = [(0.0, 0.0), (1.0, 0.0)]
    cum = g.cumulative_distances(line)
    assert g.interpolate_along(line, cum, -5)[0] == (0.0, 0.0)
    assert g.interpolate_along(line, cum, 1e9)[0] == (1.0, 0.0)


def test_simplify_drops_collinear_points():
    line = [(0.0, x / 10) for x in range(11)]
    assert g.simplify(line, 1e-6) == [(0.0, 0.0), (0.0, 1.0)]


def test_overlap_and_backtrack():
    a = [(40.0, -100.0 + x / 10) for x in range(21)]
    shifted = [(41.0, lon) for _, lon in a]
    assert g.overlap_ratio(a, a) == 1.0
    assert g.overlap_ratio(a, shifted) == 0.0
    out_and_back = a + list(reversed(a))
    assert g.has_backtrack(out_and_back)
    assert not g.has_backtrack(a)


def test_destination_point_round_trip():
    start = (40.0, -100.0)
    end = g.destination_point(start, 90, 50_000)
    assert g.haversine_m(start, end) == pytest.approx(50_000, rel=1e-6)
    assert g.bearing_deg(start, end) == pytest.approx(90, abs=0.5)
