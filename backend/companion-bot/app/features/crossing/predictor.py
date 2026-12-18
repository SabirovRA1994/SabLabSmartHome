from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone, tzinfo
from enum import Enum
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError


def resolve_tz(tz_name: str = "Europe/Moscow") -> tzinfo:
    try:
        return ZoneInfo(tz_name)
    except ZoneInfoNotFoundError:
        if tz_name in {"Europe/Moscow", "MSK"}:
            return timezone(timedelta(hours=3), "MSK")
        raise


class CrossingStatus(str, Enum):
    GREEN = "green"
    YELLOW = "yellow"
    RED = "red"


@dataclass(frozen=True)
class TrainPass:
    """Single train pass through Udelnaya crossing."""

    pass_time: datetime
    number: str
    title: str
    direction: str  # "to_city" | "to_oblast" | "unknown"
    transport_type: str = "suburban"  # "suburban" | "train"
    express_type: str = ""
    estimated: bool = False  # True if pass time interpolated for non-stop train
    thread_uid: str = ""

    @property
    def direction_label(self) -> str:
        if self.direction == "to_city":
            return "в город"
        if self.direction == "to_oblast":
            return "в область"
        return self.title or "поезд"


@dataclass(frozen=True)
class ClosureWindow:
    """Continuous merged crossing closure interval."""

    start: datetime
    end: datetime
    trains: tuple[TrainPass, ...]


@dataclass(frozen=True)
class CrossingForecast:
    status: CrossingStatus
    checked_at: datetime
    eta_min: datetime
    eta_max: datetime
    blocking_window: ClosureWindow | None
    next_window: ClosureWindow | None
    minutes_to_next_closure: int | None
    reason: str
    summary: str


def to_tz(dt: datetime, tz: tzinfo) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=tz)
    return dt.astimezone(tz)


def merge_closure_windows(
    trains: list[TrainPass],
    *,
    before_min: int,
    after_min: int,
    merge_gap_min: int,
    tz: tzinfo,
) -> list[ClosureWindow]:
    """Build [t - before_min, t + after_min] windows and merge overlaps / gaps <= merge_gap_min."""
    if not trains:
        return []
    before_delta = timedelta(minutes=before_min)
    after_delta = timedelta(minutes=after_min)
    gap_delta = timedelta(minutes=merge_gap_min)

    normalized = sorted(
        (
            TrainPass(
                pass_time=to_tz(t.pass_time, tz),
                number=t.number,
                title=t.title,
                direction=t.direction,
                transport_type=t.transport_type,
                express_type=t.express_type,
                estimated=t.estimated,
                thread_uid=t.thread_uid,
            )
            for t in trains
        ),
        key=lambda t: t.pass_time,
    )

    merged: list[ClosureWindow] = []
    cur_start = normalized[0].pass_time - before_delta
    cur_end = normalized[0].pass_time + after_delta
    cur_trains: list[TrainPass] = [normalized[0]]

    for train in normalized[1:]:
        w_start = train.pass_time - before_delta
        w_end = train.pass_time + after_delta
        if w_start <= cur_end + gap_delta:
            if w_end > cur_end:
                cur_end = w_end
            cur_trains.append(train)
        else:
            merged.append(ClosureWindow(start=cur_start, end=cur_end, trains=tuple(cur_trains)))
            cur_start = w_start
            cur_end = w_end
            cur_trains = [train]

    merged.append(ClosureWindow(start=cur_start, end=cur_end, trains=tuple(cur_trains)))
    return merged


def _minutes_between(earlier: datetime, later: datetime) -> int:
    secs = (later - earlier).total_seconds()
    if secs <= 0:
        return 0
    return int(math.floor(secs / 60.0 + 1e-9))


def evaluate_crossing(
    now: datetime,
    trains: list[TrainPass],
    *,
    travel_min: int,
    travel_max: int,
    before_min: int = 5,
    after_min: int = 8,
    edge_margin_min: int = 3,
    merge_gap_min: int = 2,
    tz_name: str = "Europe/Moscow",
) -> CrossingForecast:
    """Pure crossing forecast for arrival interval [now + travel_min, now + travel_max]."""
    tz = resolve_tz(tz_name)
    now_local = to_tz(now, tz)
    t_min = max(0, travel_min)
    t_max = max(t_min, travel_max)

    eta_min = now_local + timedelta(minutes=t_min)
    eta_max = now_local + timedelta(minutes=t_max)
    eta_mid = now_local + timedelta(seconds=(t_min + t_max) * 30.0)
    margin = timedelta(minutes=max(0, edge_margin_min))
    safe_end = eta_max + margin

    windows = merge_closure_windows(
        trains,
        before_min=before_min,
        after_min=after_min,
        merge_gap_min=merge_gap_min,
        tz=tz,
    )

    # All windows that touch [eta_min, safe_end)
    touching = [w for w in windows if w.start < safe_end and w.end > eta_min]
    next_after_now = next((w for w in windows if w.start > now_local), None)
    next_after_eta = next((w for w in windows if w.start >= safe_end), None)

    if not touching:
        mins_to_next = (
            _minutes_between(now_local, next_after_eta.start)
            if next_after_eta is not None
            else None
        )
        if next_after_eta is not None and mins_to_next is not None:
            summary = (
                f"Успеваешь, можно ехать через Удельную. "
                f"Закроется примерно через {mins_to_next} мин (в {next_after_eta.start.strftime('%H:%M')}) — "
                f"успеваешь даже с пробками."
            )
        else:
            summary = "Успеваешь, можно ехать через Удельную — ближайших поездов в расписании нет."
        return CrossingForecast(
            status=CrossingStatus.GREEN,
            checked_at=now_local,
            eta_min=eta_min,
            eta_max=eta_max,
            blocking_window=None,
            next_window=next_after_eta,
            minutes_to_next_closure=mins_to_next,
            reason="clear",
            summary=summary,
        )

    # Check if any touching window causes RED:
    # - midpoint of arrival interval is already inside closure
    # - or entire arrival interval is inside closure
    # - or fast arrival is inside closure and it remains closed beyond edge_margin_min
    red_window: ClosureWindow | None = None
    for w in touching:
        mid_inside = w.start <= eta_mid < w.end
        full_inside = w.start <= eta_min and w.end >= eta_max
        fast_deep_inside = w.start <= eta_min < w.end and (w.end - eta_min) > margin
        if mid_inside or full_inside or fast_deep_inside:
            red_window = w
            break

    if red_window is not None:
        if red_window.start <= now_local:
            summary = (
                f"Переезд сейчас закрыт (до ~{red_window.end.strftime('%H:%M')}) — "
                f"лучше сразу в объезд."
            )
        else:
            mins = _minutes_between(now_local, red_window.start)
            summary = (
                f"Закроется примерно через {mins} мин (в {red_window.start.strftime('%H:%M')}) — "
                f"попадёшь в закрытие, лучше сразу в объезд."
            )
        return CrossingForecast(
            status=CrossingStatus.RED,
            checked_at=now_local,
            eta_min=eta_min,
            eta_max=eta_max,
            blocking_window=red_window,
            next_window=next_after_now,
            minutes_to_next_closure=(
                _minutes_between(now_local, red_window.start)
                if red_window.start > now_local
                else 0
            ),
            reason="closed_in_path",
            summary=summary,
        )

    # Otherwise YELLOW: fast arrival might slip through, but eta_max/margin hits closure
    # or crossing is only just reopening around eta_min.
    first = touching[0]
    if first.start <= eta_min < first.end:
        summary = (
            f"Переезд только-только открывается к приезду (~{first.end.strftime('%H:%M')}) — "
            f"возможен хвост пробки. Если на дороге плотно, лучше в объезд."
        )
        reason = "just_opening"
    else:
        mins = _minutes_between(now_local, first.start)
        summary = (
            f"На грани: без пробок можно успеть, но закроется через ~{mins} мин "
            f"(в {first.start.strftime('%H:%M')}). Если на дороге плотно — лучше сразу в объезд."
        )
        reason = "closing_on_edge"

    return CrossingForecast(
        status=CrossingStatus.YELLOW,
        checked_at=now_local,
        eta_min=eta_min,
        eta_max=eta_max,
        blocking_window=first,
        next_window=first,
        minutes_to_next_closure=(
            _minutes_between(now_local, first.start) if first.start > now_local else 0
        ),
        reason=reason,
        summary=summary,
    )


def upcoming_windows(
    now: datetime,
    trains: list[TrainPass],
    *,
    horizon_hours: int = 2,
    before_min: int = 5,
    after_min: int = 8,
    merge_gap_min: int = 2,
    tz_name: str = "Europe/Moscow",
) -> list[ClosureWindow]:
    """Return merged closure windows intersecting [now, now + horizon_hours]."""
    tz = resolve_tz(tz_name)
    now_local = to_tz(now, tz)
    horizon_end = now_local + timedelta(hours=max(1, horizon_hours))
    windows = merge_closure_windows(
        trains,
        before_min=before_min,
        after_min=after_min,
        merge_gap_min=merge_gap_min,
        tz=tz,
    )
    return [w for w in windows if w.end > now_local and w.start <= horizon_end]
