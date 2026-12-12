from __future__ import annotations

from datetime import UTC, datetime, timedelta

from rest_framework import serializers

MAX_LOAD_LBS = 80_000
MAX_DEPARTURE_AHEAD = timedelta(days=10)
DEPARTURE_GRACE = timedelta(hours=1)


class PlaceSerializer(serializers.Serializer):
    label = serializers.CharField(max_length=200)
    lat = serializers.FloatField(min_value=-90, max_value=90)
    lon = serializers.FloatField(min_value=-180, max_value=180)


class PlanRequestSerializer(serializers.Serializer):
    origin = PlaceSerializer()
    destination = PlaceSerializer()
    departure = serializers.DateTimeField()
    load_lbs = serializers.FloatField(min_value=0, max_value=MAX_LOAD_LBS)
    interval_miles = serializers.ChoiceField(choices=[10, 25, 50])
    # Off unless asked for: the brief's ETAs are driving time only; HOS breaks are an opt-in.
    hos = serializers.BooleanField(default=False)

    def validate_departure(self, value: datetime) -> datetime:
        if value.tzinfo is None:
            raise serializers.ValidationError("Departure must include a timezone offset.")
        now = datetime.now(UTC)
        if value < now - DEPARTURE_GRACE:
            raise serializers.ValidationError("Departure is in the past.")
        if value > now + MAX_DEPARTURE_AHEAD:
            raise serializers.ValidationError(
                "Departure must be within 10 days so the whole trip "
                "stays inside the forecast window."
            )
        return value

    def validate(self, attrs: dict) -> dict:
        o, d = attrs["origin"], attrs["destination"]
        if abs(o["lat"] - d["lat"]) < 1e-4 and abs(o["lon"] - d["lon"]) < 1e-4:
            raise serializers.ValidationError(
                {"destination": "Destination must differ from origin."}
            )
        return attrs


class LineField(serializers.ListField):
    child = serializers.ListField(child=serializers.FloatField(), min_length=2, max_length=2)


class HeatmapRequestSerializer(serializers.Serializer):
    routes = serializers.ListField(
        child=LineField(min_length=2, max_length=20_000), min_length=1, max_length=3
    )
    departure = serializers.DateTimeField()
    load_lbs = serializers.FloatField(min_value=0, max_value=MAX_LOAD_LBS)

    def validate_routes(self, value: list) -> list:
        for line in value:
            for lon, lat in line:
                if not (-180 <= lon <= 180 and -90 <= lat <= 90):
                    raise serializers.ValidationError("Coordinates out of range.")
        return value


class GeocodeQuerySerializer(serializers.Serializer):
    q = serializers.CharField(min_length=2, max_length=120)
    limit = serializers.IntegerField(min_value=1, max_value=10, default=6)
