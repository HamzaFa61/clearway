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


def osrm_route(coords, durations, *, total=None, steps=()):
    route = {
        "geometry": {"coordinates": [[lon, lat] for lat, lon in coords]},
        "duration": total if total is not None else sum(durations or [0]),
        "legs": [{"annotation": {"duration": durations}, "steps": list(steps)}],
    }
    if durations is None:
        del route["legs"][0]["annotation"]
    return route


def test_parse_osrm_caps_car_speeds_at_65_mph():
    coords = [(40.0, -100.0), (40.0, -99.0)]  # ~85 km
    route = routing._parse_osrm_route(osrm_route(coords, [600.0]))  # car says 10 min
    capped_s = route.distance_m / routing.TRUCK_MAX_SPEED_MS
    assert route.total_drive_s == pytest.approx(capped_s)
    assert route.provider == "osrm"


def test_parse_osrm_keeps_slower_than_cap_segment_times():
    coords = [(40.0, -100.0), (40.0, -99.0)]
    route = routing._parse_osrm_route(osrm_route(coords, [7200.0]))
    assert route.total_drive_s == pytest.approx(7200.0)


def test_parse_osrm_spreads_total_time_by_distance_without_annotations():
    coords = [(40.0, -100.0), (40.0, -99.0), (40.0, -97.0)]
    route = routing._parse_osrm_route(osrm_route(coords, None, total=30_000.0))
    assert route.total_drive_s == pytest.approx(30_000.0, rel=1e-3)
    assert route.drive_s[1] == pytest.approx(10_000.0, rel=1e-2)  # one third of the distance


def test_parse_osrm_names_roads_by_ref_then_name():
    coords = [(40.0, -100.0), (40.0, -99.0)]
    steps = [
        {"ref": "I 94; US 52", "name": "Main", "distance": 1000.0},
        {"ref": "", "name": "Main Street", "distance": 200.0},
        {"name": "", "distance": 50.0},
        {"ref": "I 94", "distance": 500.0},
    ]
    route = routing._parse_osrm_route(osrm_route(coords, [9000.0], steps=steps))
    assert route.roads == {"I 94": 1500.0, "Main Street": 200.0}


def test_osrm_rejects_non_ok_codes(monkeypatch):
    monkeypatch.setattr(
        routing, "request_json", lambda *_, **__: {"code": "NoRoute", "message": "Impossible route"}
    )
    with pytest.raises(ProviderError, match="Impossible route"):
        routing._osrm([(40, -100), (40, -96)], 0, 2)


def test_osrm_requests_lon_lat_path_and_alternatives(monkeypatch):
    seen = {}

    def fake_request(provider, method, url, params):
        seen.update(url=url, params=params)
        coords = [(40.0, -100.0), (40.0, -99.0)]
        return {"code": "Ok", "routes": [osrm_route(coords, [5000.0])] * 2}

    monkeypatch.setattr(routing, "request_json", fake_request)
    routes = routing._osrm([(40.0, -100.0), (41.5, -96.25)], 0, 2)
    assert len(routes) == 2
    assert seen["url"].endswith("/-100.000000,40.000000;-96.250000,41.500000")
    assert seen["params"]["alternatives"] == "2"


def valhalla_trip(coords, seconds, street="I 80"):
    return {
        "legs": [
            {
                "shape": encode(coords),
                "maneuvers": [
                    {
                        "begin_shape_index": 0,
                        "end_shape_index": len(coords) - 1,
                        "time": seconds,
                        "street_names": [street],
                    }
                ],
            }
        ]
    }


def test_valhalla_sends_gross_truck_weight_and_parses_alternates(monkeypatch):
    seen = {}

    def fake_request(provider, method, url, json):
        seen["body"] = json
        return {
            "trip": valhalla_trip([(40.0, -100.0), (40.0, -99.0)], 3600),
            "alternates": [{"trip": valhalla_trip([(40.0, -100.0), (40.5, -99.0)], 4000, "US 6")}],
        }

    monkeypatch.setattr(routing, "request_json", fake_request)
    routes = routing._valhalla([(40.0, -100.0), (40.0, -99.0)], 42_000, 2)
    assert [r.total_drive_s for r in routes] == pytest.approx([3600, 4000])
    gross_t = (routing.TRACTOR_TRAILER_TARE_LBS + 42_000) / routing.LBS_PER_METRIC_TON
    assert seen["body"]["costing"] == "truck"
    assert seen["body"]["costing_options"]["truck"]["weight"] == round(gross_t, 2)
    assert seen["body"]["alternates"] == 2


def test_valhalla_splits_via_requests_into_legs(monkeypatch):
    calls = []

    def fake_request(provider, method, url, json):
        a, b = json["locations"]
        calls.append(((a["lat"], a["lon"]), (b["lat"], b["lon"])))
        return {"trip": valhalla_trip([(a["lat"], a["lon"]), (b["lat"], b["lon"])], 1800)}

    monkeypatch.setattr(routing, "request_json", fake_request)
    stops = [(40.0, -100.0), (41.0, -99.0), (40.0, -98.0)]
    [route] = routing._valhalla(stops, 0, 2)
    assert calls == [(stops[0], stops[1]), (stops[1], stops[2])]
    assert route.total_drive_s == pytest.approx(3600)
    assert route.coords[0] == pytest.approx(stops[0])
    assert route.coords[-1] == pytest.approx(stops[-1])


def test_fetch_routes_warns_when_fewer_than_three_routes_exist(monkeypatch):
    primary = make_route(line(40, -100, -96), 4)

    def only_primary(locations, load, alternates):
        if len(locations) == 2:
            return [primary, primary]  # a duplicate alternate is dropped as not distinct
        raise ProviderError("valhalla", "no detour")

    monkeypatch.setattr(routing, "_valhalla", only_primary)
    routes, warnings = routing.fetch_routes((40, -100), (40, -96), 0)
    assert routes == [primary]
    assert warnings == ["Only 1 meaningfully different route(s) exist for this trip."]


def test_detours_that_are_too_slow_are_rejected(monkeypatch):
    primary = make_route(line(40, -100, -96), 4)

    def slow_detours(locations, load, alternates):
        if len(locations) == 2:
            return [primary]
        return [make_route([locations[0], locations[1], locations[2]], 4 * 1.6)]

    monkeypatch.setattr(routing, "_valhalla", slow_detours)
    routes, _ = routing.fetch_routes((40, -100), (40, -96), 0)
    assert routes == [primary]
