import pytest
import requests

from trips.services import http
from trips.services.http import ProviderError, request_json


class FakeResponse:
    def __init__(self, status_code, body=None, *, invalid_json=False):
        self.status_code = status_code
        self._body = body
        self._invalid_json = invalid_json

    def json(self):
        if self._invalid_json:
            raise ValueError("not json")
        return self._body


@pytest.fixture
def respond(monkeypatch):
    """Make the shared session return `response` (or raise it, if it is an exception)."""
    seen = {}

    def install(response):
        def fake_request(method, url, timeout, **kwargs):
            seen.update(method=method, url=url, timeout=timeout, **kwargs)
            if isinstance(response, Exception):
                raise response
            return response

        monkeypatch.setattr(http.session, "request", fake_request)
        return seen

    return install


def test_returns_parsed_body_and_passes_request_through(respond):
    seen = respond(FakeResponse(200, {"ok": True}))
    body = request_json("photon", "GET", "https://example.test/api", params={"q": "x"}, timeout=8)
    assert body == {"ok": True}
    assert seen == {
        "method": "GET",
        "url": "https://example.test/api",
        "timeout": 8,
        "params": {"q": "x"},
    }


def test_network_failure_becomes_unreachable(respond):
    respond(requests.ConnectionError("refused"))
    with pytest.raises(ProviderError) as info:
        request_json("valhalla", "POST", "https://example.test")
    assert info.value.provider == "valhalla"
    assert info.value.user_message == "service unreachable"
    assert info.value.status is None


def test_rate_limit_is_flagged_with_429(respond):
    respond(FakeResponse(429, invalid_json=True))
    with pytest.raises(ProviderError) as info:
        request_json("open-meteo", "GET", "https://example.test")
    assert info.value.status == 429
    assert "rate limited" in info.value.user_message


def test_non_json_body_is_an_invalid_response(respond):
    respond(FakeResponse(200, invalid_json=True))
    with pytest.raises(ProviderError, match=r"invalid response \(200\)"):
        request_json("osrm", "GET", "https://example.test")


@pytest.mark.parametrize(
    ("body", "message"),
    [
        ({"error": "No path could be found"}, "No path could be found"),
        ({"reason": "Bad coordinates"}, "Bad coordinates"),
        ({"message": "Too far"}, "Too far"),
        ({"unrelated": 1}, "HTTP 400"),
        (["not", "a", "dict"], "HTTP 400"),
    ],
)
def test_error_status_uses_provider_detail_when_present(respond, body, message):
    respond(FakeResponse(400, body))
    with pytest.raises(ProviderError) as info:
        request_json("valhalla", "POST", "https://example.test")
    assert info.value.user_message == message
    assert info.value.status == 400


def test_session_retries_gateway_errors_and_identifies_itself():
    adapter = http.session.get_adapter("https://example.test")
    assert adapter.max_retries.total == 2
    assert set(adapter.max_retries.status_forcelist) == {502, 503, 504}
    assert http.session.headers["User-Agent"].startswith("Clearway/")
