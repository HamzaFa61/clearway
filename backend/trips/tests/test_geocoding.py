import pytest

from trips.services import geocoding


def feature(lon, lat, **props):
    return {"geometry": {"coordinates": [lon, lat]}, "properties": props}


@pytest.mark.parametrize(
    ("props", "expected"),
    [
        (
            {"name": "Denver", "state": "Colorado", "country": "United States"},
            ("Denver", "Colorado, United States"),
        ),
        # A place named after its city does not repeat the city in the detail line.
        (
            {"name": "Chicago", "city": "Chicago", "state": "Illinois"},
            ("Chicago", "Illinois"),
        ),
        (
            {"housenumber": "233", "street": "S Wacker Dr", "city": "Chicago"},
            ("233 S Wacker Dr", "Chicago"),
        ),
        ({"street": "Main St", "city": "Billings"}, ("Main St", "Billings")),
        ({"city": "Billings"}, ("", "Billings")),
    ],
)
def test_label_builds_name_and_detail(props, expected):
    assert geocoding._label(props) == expected


def test_search_maps_features_and_skips_nameless_ones(monkeypatch):
    seen = {}

    def fake_request(provider, method, url, params, timeout):
        seen.update(provider=provider, params=params)
        return {
            "features": [
                feature(-104.98, 39.74, name="Denver", state="Colorado"),
                feature(0, 0, country="Nowhere"),
            ]
        }

    monkeypatch.setattr(geocoding, "request_json", fake_request)
    results = geocoding.search("denver", limit=3)
    assert results == [{"name": "Denver", "detail": "Colorado", "lat": 39.74, "lon": -104.98}]
    assert seen == {"provider": "photon", "params": {"q": "denver", "limit": 3, "lang": "en"}}


def test_search_is_cached_case_insensitively(monkeypatch):
    calls = []

    def fake_request(*_, **__):
        calls.append(1)
        return {"features": [feature(-87.6, 41.9, name="Chicago")]}

    monkeypatch.setattr(geocoding, "request_json", fake_request)
    first = geocoding.search("Chicago")
    assert geocoding.search("chicago") == first
    assert len(calls) == 1
    # A different limit is a different query.
    geocoding.search("chicago", limit=2)
    assert len(calls) == 2
