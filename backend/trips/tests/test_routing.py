import pytest

from trips.services import routing
from trips.services.geometry import cumulative_distances
from trips.services.http import ProviderError
from trips.services.routing import Route


def line(lat: float, lon0: float, lon1: float, n: int = 50) -> list[tuple[float, float]]:
    return [(lat, lon0 + (lon1 - lon0) * k / n) for k in range(n + 1)]


def make_route(coords, hours: float, roads: dict[str, float] | None = None) -> Route:
    cum = cumulative_distances(coords)
    times = [hours * 3600 * d / cum[-1] for d in cum]
    return Route(coords, cum, times, roads or {"I 1": cum[-1]}, "valhalla")


def encode(coords: list[tuple[float, float]], precision: int = 6) -> str:
    factor, out, prev = 10**precision, [], (0, 0)
    for lat, lon in coords:
        cur = (round(lat * factor), round(lon * factor))
        for delta in (cur[0] - prev[0], cur[1] - prev[1]):
            v = ~(delta << 1) if delta < 0 else delta << 1
            while v >= 0x20:
                out.append(chr((0x20 | (v & 0x1F)) + 63))
                v >>= 5
            out.append(chr(v + 63))
        prev = cur
    return "".join(out)


def test_parse_valhalla_trip_distributes_maneuver_time():
    shape = encode([(40.0, -100.0), (40.0, -99.9), (40.0, -99.7)])
    trip = {
        "legs": [
            {
                "shape": shape,
                "maneuvers": [
                    {
                        "begin_shape_index": 0,
                        "end_shape_index": 2,
                        "time": 300,
                        "length": 25.6,
                        "street_names": ["I 80"],
                    }
                ],
            }
        ]
    }
    route = routing._parse_valhalla_trip(trip)
    assert route.coords[0] == pytest.approx((40.0, -100.0))
    assert route.drive_s[-1] == pytest.approx(300)
    assert route.drive_s[1] == pytest.approx(100, rel=1e-3)  # one third of the distance
    assert list(route.roads) == ["I 80"]


def test_concat_joins_time_and_roads():
    a = make_route(line(40, -100, -99), 1, {"I 1": 1.0})
    b = make_route(line(40, -99, -98), 2, {"I 1": 1.0, "US 2": 5.0})
    joined = routing.concat(a, b)
    assert len(joined.coords) == len(a.coords) + len(b.coords) - 1
    assert joined.total_drive_s == pytest.approx(3 * 3600)
    assert joined.roads == {"I 1": 2.0, "US 2": 5.0}


def test_describe_prefers_roads_unique_to_each_route():
    a = make_route(line(40, -100, -99), 1, {"I 80": 80_000, "I 76": 9_000})
    b = make_route(line(40, -100, -99), 1, {"I 80": 70_000, "US 20": 20_000})
    labels = routing.describe([a, b])
    assert labels[0].startswith("I 80")
    assert "US 20" in labels[1]


def test_fetch_routes_fills_to_three_with_detours(monkeypatch):
    primary = make_route(line(40, -100, -96), 4)

    def fake_valhalla(locations, load, alternates):
        if len(locations) == 2:
            return [primary]
        via = locations[1]
        return [make_route([locations[0], via, locations[2]], 5)]

    monkeypatch.setattr(routing, "_valhalla", fake_valhalla)
    routes, warnings = routing.fetch_routes((40, -100), (40, -96), 30_000)
    assert len(routes) == 3
    assert warnings == []
    assert routes[0] is primary


def test_falls_back_to_osrm_with_warning(monkeypatch):
    def boom(*_):
        raise ProviderError("valhalla", "down")

    def fake_osrm(locations, load, alternates):
        return [make_route(line(40 + k, -100, -96), 4 + k) for k in range(3)]

    monkeypatch.setattr(routing, "_valhalla", boom)
    monkeypatch.setattr(routing, "_osrm", fake_osrm)
    routes, warnings = routing.fetch_routes((40, -100), (40, -96), 0)
    assert len(routes) == 3
    assert "65 mph" in warnings[0]


def test_no_route_raises(monkeypatch):
    def boom(*_):
        raise ProviderError("x", "No path could be found")

    monkeypatch.setattr(routing, "_valhalla", boom)
    monkeypatch.setattr(routing, "_osrm", boom)
    with pytest.raises(routing.NoRouteError):
        routing.fetch_routes((40, -100), (40, -96), 0)
