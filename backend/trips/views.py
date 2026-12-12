from __future__ import annotations

import logging

from rest_framework import status
from rest_framework.decorators import api_view, throttle_classes
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.throttling import AnonRateThrottle

from .serializers import GeocodeQuerySerializer, HeatmapRequestSerializer, PlanRequestSerializer
from .services import geocoding
from .services.heatmap import build_heatmap
from .services.http import ProviderError
from .services.planner import PlanInput, plan_trip
from .services.routing import NoRouteError

logger = logging.getLogger("clearway.api")


class PlanThrottle(AnonRateThrottle):
    scope = "plan"


def _provider_error(exc: ProviderError) -> Response:
    code = status.HTTP_503_SERVICE_UNAVAILABLE if exc.status == 429 else status.HTTP_502_BAD_GATEWAY
    return Response(
        {"error": f"{exc.provider.title()} — {exc.user_message}", "provider": exc.provider},
        status=code,
    )


@api_view(["GET"])
def health(_request: Request) -> Response:
    return Response({"status": "ok"})


@api_view(["GET"])
def geocode(request: Request) -> Response:
    params = GeocodeQuerySerializer(data=request.query_params)
    params.is_valid(raise_exception=True)
    try:
        results = geocoding.search(params.validated_data["q"], params.validated_data["limit"])
    except ProviderError as exc:
        return _provider_error(exc)
    return Response({"results": results})


@api_view(["POST"])
@throttle_classes([PlanThrottle])
def plan(request: Request) -> Response:
    body = PlanRequestSerializer(data=request.data)
    body.is_valid(raise_exception=True)
    data = body.validated_data
    inp = PlanInput(
        origin=(data["origin"]["lat"], data["origin"]["lon"]),
        destination=(data["destination"]["lat"], data["destination"]["lon"]),
        origin_label=data["origin"]["label"],
        destination_label=data["destination"]["label"],
        departure=data["departure"],
        load_lbs=data["load_lbs"],
        interval_miles=int(data["interval_miles"]),
        hos_enabled=data["hos"],
    )
    try:
        result = plan_trip(inp)
    except NoRouteError as exc:
        return Response({"error": str(exc)}, status=status.HTTP_422_UNPROCESSABLE_ENTITY)
    except ProviderError as exc:
        return _provider_error(exc)
    return Response(result)


@api_view(["POST"])
@throttle_classes([PlanThrottle])
def heatmap(request: Request) -> Response:
    body = HeatmapRequestSerializer(data=request.data)
    body.is_valid(raise_exception=True)
    data = body.validated_data
    lines = [[(lat, lon) for lon, lat in line] for line in data["routes"]]
    try:
        result = build_heatmap(lines, data["departure"], data["load_lbs"])
    except ProviderError as exc:
        return _provider_error(exc)
    return Response(result)
