"""Simplified FMCSA hours-of-service model for turning driving time into clock time.

Property-carrying drivers may drive at most 11 hours after 10 consecutive hours off duty,
and need a 30-minute break after 8 cumulative hours of driving. We model exactly that:
each 11-hour driving shift contains one 30-minute break after hour 8 and is followed by a
10-hour rest. (The 14-hour on-duty window and 60/70-hour weekly limits are not modelled.)
"""

from __future__ import annotations

import math
from dataclasses import dataclass

SHIFT_DRIVE_S = 11 * 3600
BREAK_AFTER_S = 8 * 3600
BREAK_S = 30 * 60
REST_S = 10 * 3600


@dataclass(frozen=True)
class Stop:
    kind: str  # "break" | "rest"
    drive_s: float  # driving time completed when the stop starts
    elapsed_s: float  # clock time since departure when the stop starts
    duration_s: float


def elapsed_seconds(drive_s: float, *, enabled: bool = True) -> float:
    """Clock time needed to accumulate `drive_s` seconds of driving."""
    if not enabled or drive_s <= 0:
        return max(0.0, drive_s)
    completed_shifts = math.ceil(drive_s / SHIFT_DRIVE_S) - 1
    into_shift = drive_s - completed_shifts * SHIFT_DRIVE_S
    extra = completed_shifts * (BREAK_S + REST_S)
    if into_shift > BREAK_AFTER_S:
        extra += BREAK_S
    return drive_s + extra


def stops_for_trip(total_drive_s: float, *, enabled: bool = True) -> list[Stop]:
    """Breaks and rests taken strictly before the destination is reached."""
    if not enabled:
        return []
    stops: list[Stop] = []
    shift = 0
    while True:
        shift_start = shift * SHIFT_DRIVE_S
        brk = shift_start + BREAK_AFTER_S
        if brk >= total_drive_s:
            break
        stops.append(Stop("break", brk, elapsed_seconds(brk), BREAK_S))
        rest = shift_start + SHIFT_DRIVE_S
        if rest >= total_drive_s:
            break
        stops.append(Stop("rest", rest, elapsed_seconds(rest), REST_S))
        shift += 1
    return stops
