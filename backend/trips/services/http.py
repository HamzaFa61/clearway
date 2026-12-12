"""Shared HTTP session and errors for third-party providers."""

from __future__ import annotations

import logging
import time
from typing import Any

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

logger = logging.getLogger("clearway.providers")

USER_AGENT = "Clearway/0.1 (weather-aware truck routing)"
DEFAULT_TIMEOUT_S = 20


class ProviderError(Exception):
    """A third-party service failed or returned something unusable."""

    def __init__(self, provider: str, message: str, *, status: int | None = None):
        super().__init__(f"{provider}: {message}")
        self.provider = provider
        self.status = status
        self.user_message = message


def _build_session() -> requests.Session:
    session = requests.Session()
    retry = Retry(
        total=2,
        backoff_factor=0.4,
        status_forcelist=(502, 503, 504),
        allowed_methods=frozenset({"GET", "POST"}),
    )
    adapter = HTTPAdapter(max_retries=retry, pool_maxsize=16)
    session.mount("https://", adapter)
    session.mount("http://", adapter)
    session.headers["User-Agent"] = USER_AGENT
    return session


session = _build_session()


def request_json(
    provider: str,
    method: str,
    url: str,
    *,
    timeout: float = DEFAULT_TIMEOUT_S,
    **kwargs: Any,
) -> Any:
    started = time.perf_counter()
    try:
        resp = session.request(method, url, timeout=timeout, **kwargs)
    except requests.RequestException as exc:
        logger.warning("provider=%s error=%s", provider, exc.__class__.__name__)
        raise ProviderError(provider, "service unreachable") from exc
    elapsed_ms = (time.perf_counter() - started) * 1000
    logger.info("provider=%s status=%s ms=%.0f", provider, resp.status_code, elapsed_ms)
    if resp.status_code == 429:
        raise ProviderError(provider, "rate limited, try again shortly", status=429)
    try:
        body = resp.json()
    except ValueError as exc:
        raise ProviderError(provider, f"invalid response ({resp.status_code})") from exc
    if resp.status_code >= 400:
        detail = (
            body.get("error") or body.get("reason") or body.get("message")
            if isinstance(body, dict)
            else None
        )
        raise ProviderError(
            provider, str(detail or f"HTTP {resp.status_code}"), status=resp.status_code
        )
    return body
