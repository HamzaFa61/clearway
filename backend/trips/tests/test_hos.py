import pytest

from trips.services import hos

HOUR = 3600


@pytest.mark.parametrize(
    ("drive_h", "elapsed_h"),
    [
        (0, 0),
        (5, 5),
        (8, 8),  # break starts once 8 h is reached, so the 8 h mark itself is not delayed
        (9, 9.5),
        (11, 11.5),  # end of first shift: break taken, rest not yet
        (12, 22.5),  # 11 + 0.5 break + 10 rest + 1
        (20, 31),  # 2nd shift: 9 h in → 11 + 10.5 + 9 + 0.5
        (22, 33),  # exactly 11 h into shift 2: no second rest yet
        (23, 44),
    ],
)
def test_elapsed_time(drive_h, elapsed_h):
    assert hos.elapsed_seconds(drive_h * HOUR) == pytest.approx(elapsed_h * HOUR)


def test_disabled_returns_drive_time():
    assert hos.elapsed_seconds(20 * HOUR, enabled=False) == 20 * HOUR


def test_elapsed_is_monotonic():
    values = [hos.elapsed_seconds(m * 60) for m in range(0, 60 * 40, 7)]
    assert values == sorted(values)


def test_stops_for_long_trip():
    stops = hos.stops_for_trip(25 * HOUR)
    assert [s.kind for s in stops] == ["break", "rest", "break", "rest"]
    assert stops[1].elapsed_s == pytest.approx(11.5 * HOUR)
    assert stops[2].elapsed_s == pytest.approx((11 + 10.5 + 8) * HOUR)


def test_no_stops_on_short_trip_or_at_destination():
    assert hos.stops_for_trip(7 * HOUR) == []
    assert [s.kind for s in hos.stops_for_trip(11 * HOUR)] == ["break"]
