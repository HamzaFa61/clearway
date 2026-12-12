"""Place search via Photon (OpenStreetMap data), cached."""

from __future__ import annotations

import hashlib

from django.conf import settings
from django.core.cache import cache

from .http import request_json

CACHE_TTL_S = 24 * 3600


def _label(props: dict) -> tuple[str, str]:
    name = props.get("name") or props.get("street") or ""
    if props.get("housenumber") and props.get("street"):
        name = f"{props['housenumber']} {props['street']}"
    region = [props.get(k) for k in ("city", "state", "country")]
    detail = ", ".join(dict.fromkeys(p for p in region if p and p != name))
    return name, detail


def search(query: str, limit: int = 6) -> list[dict]:
    key = "geo:" + hashlib.sha1(f"{query.lower()}|{limit}".encode()).hexdigest()
    if (hit := cache.get(key)) is not None:
        return hit
    data = request_json(
        "photon",
        "GET",
        settings.PHOTON_URL,
        params={"q": query, "limit": limit, "lang": "en"},
        timeout=8,
    )
    results = []
    for feature in data.get("features", []):
        lon, lat = feature["geometry"]["coordinates"]
        name, detail = _label(feature.get("properties", {}))
        if name:
            results.append({"name": name, "detail": detail, "lat": lat, "lon": lon})
    cache.set(key, results, CACHE_TTL_S)
    return results
