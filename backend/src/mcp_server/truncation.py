"""Keep one tool result inside a sane share of the model's context.

Five strategies, applied in order and only as far as needed:

1. **Clamp ``page_size`` in the arguments**, before the call. The REST API allows
   up to 500 rows; a 500-row list would consume the whole context, so the
   argument is rewritten rather than the response repaired after the fact.
2. **Page-size refit** (``refit_paged_response``). A paged list that is still too
   large is re-requested with a smaller ``page_size`` that divides the old one, so
   the first row stays put and the ``page`` / ``page_size`` / ``total_pages`` in
   the result describe exactly what came back. Paging with them reaches every row
   once. Slicing a page *after* fetching it would leave rows no page can reach.
3. **Recursive string clamping.** The company profile carries a base64 logo, and
   a single string can blow the budget on its own.
4. **Envelope-aware item slicing.** Last resort for what a smaller page cannot fix
   (one row over budget, or a list with no paging). Paginated responses wrap their rows in
   ``items``; the array is sliced and a ``_truncated`` note attached so the model
   knows more exist and how to reach them.
5. **A final byte guard**, in case something exotic is still oversized.
"""

from __future__ import annotations

import json
from collections.abc import Awaitable, Callable
from typing import Any

import httpx

from src.mcp_server.config import (
    HARD_RESPONSE_BYTES,
    MAX_CSV_BYTES,
    MAX_CSV_ROWS,
    MAX_PAGE_SIZE,
    MAX_RESPONSE_BYTES,
    MAX_STRING_CHARS,
)

_TRUNCATION_KEY = "_truncated"
# Preferred list keys, in order, when deciding what to slice.
_ENVELOPE_KEYS = ("items", "results", "rows", "data", "entries", "records")


def json_size(payload: Any) -> int:
    try:
        return len(json.dumps(payload, default=str).encode("utf-8"))
    except (TypeError, ValueError):  # pragma: no cover - default=str covers this
        return len(str(payload).encode("utf-8"))


def clamp_page_size(arguments: dict[str, Any], limit: int = MAX_PAGE_SIZE) -> tuple[dict[str, Any], bool]:
    """Cap ``page_size``/``limit`` arguments. Returns ``(arguments, clamped)``."""
    clamped = False
    result = dict(arguments)
    for key in ("page_size", "limit", "per_page"):
        value = result.get(key)
        if value is None:
            continue
        try:
            numeric = int(value)
        except (TypeError, ValueError):
            continue
        if numeric > limit:
            result[key] = limit
            clamped = True
    return result, clamped


def clamp_strings(payload: Any, max_chars: int = MAX_STRING_CHARS) -> tuple[Any, int]:
    """Recursively shorten long strings. Returns ``(payload, clamped_count)``."""
    count = 0

    def walk(node: Any) -> Any:
        nonlocal count
        if isinstance(node, str):
            if len(node) > max_chars:
                count += 1
                return node[:max_chars] + f"… [truncated, {len(node)} chars total]"
            return node
        if isinstance(node, list):
            return [walk(item) for item in node]
        if isinstance(node, dict):
            return {key: walk(value) for key, value in node.items()}
        return node

    return walk(payload), count


def _pick_list_key(payload: dict[str, Any]) -> str | None:
    for key in _ENVELOPE_KEYS:
        if isinstance(payload.get(key), list) and payload[key]:
            return key
    # Fall back to whichever list value is the largest.
    candidates = [
        (json_size(value), key)
        for key, value in payload.items()
        if isinstance(value, list) and value
    ]
    if not candidates:
        return None
    candidates.sort(reverse=True)
    return candidates[0][1]


def _fit_items(items: list[Any], budget: int) -> int:
    """Largest prefix length of ``items`` whose JSON fits in ``budget`` bytes."""
    low, high, best = 0, len(items), 0
    while low <= high:
        middle = (low + high) // 2
        if json_size(items[:middle]) <= budget:
            best = middle
            low = middle + 1
        else:
            high = middle - 1
    return best


_MAX_REFITS = 8
_PAGE_KEYS = ("page", "page_size")


def _is_int(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _largest_divisor_at_most(number: int, limit: int) -> int:
    for candidate in range(min(limit, number), 0, -1):
        if number % candidate == 0:
            return candidate
    return 1


def _with_paging(params: list[tuple[str, str]], page: int, page_size: int) -> list[tuple[str, str]]:
    kept = [(key, value) for key, value in params if key not in _PAGE_KEYS and key != "limit" and key != "per_page"]
    return [*kept, ("page", str(page)), ("page_size", str(page_size))]


async def refit_paged_response(
    response: httpx.Response,
    params: list[tuple[str, str]],
    send: Callable[[list[tuple[str, str]]], Awaitable[httpx.Response]],
    *,
    can_page: bool,
) -> tuple[httpx.Response, dict[str, Any] | None]:
    """Re-request an oversized paged list with a page size that fits the budget.

    ``send`` repeats the call with new query pairs. The new ``page_size`` always
    divides the old one (or, for a list returned whole, the page starts at row 0),
    so the page starts at the same row as the page the caller asked for. Returns
    the response to use and a note describing the change, or the original response
    and ``None`` when nothing needed (or could be) done.
    """
    budget = MAX_RESPONSE_BYTES
    first: dict[str, Any] | None = None
    for _ in range(_MAX_REFITS):
        if response.status_code != 200 or "json" not in (response.headers.get("content-type") or ""):
            break
        try:
            payload = response.json() if response.content else None
        except ValueError:
            break
        if not isinstance(payload, dict):
            break
        key = _pick_list_key(payload)
        if key is None:
            break
        paged = _is_int(payload.get("page")) and _is_int(payload.get("page_size"))
        if not paged and not can_page:
            break
        shrunk, _clamped = clamp_strings(payload)
        if json_size(shrunk) <= budget:
            break
        items = shrunk[key]
        if len(items) <= 1:
            break
        overhead = json_size({k: v for k, v in shrunk.items() if k != key})
        target = max(1, min(_fit_items(items, max(budget - overhead, 1024)), len(items) - 1))
        if paged:
            old_size, old_page = payload["page_size"], payload["page"]
            new_size = _largest_divisor_at_most(old_size, target)
            if new_size >= old_size:
                break
            new_page = (old_page - 1) * old_size // new_size + 1
        else:
            old_size, old_page = len(items), 1
            new_size, new_page = target, 1
        retry = await send(_with_paging(params, new_page, new_size))
        if retry.status_code != 200:
            break
        if first is None:
            first = {"page_size": old_size, "page": old_page}
        response = retry
    if first is None:
        return response, None
    try:
        final = response.json()
    except ValueError:  # pragma: no cover - the retry was parsed above
        return response, None
    note = {
        "requested_page_size": first["page_size"],
        "page_size": final.get("page_size"),
        "page": final.get("page"),
        "total_pages": final.get("total_pages"),
        "hint": (
            "page_size was lowered so every row fits in the response. `page`, `page_size` and "
            "`total_pages` in this result use the new size: keep that page_size and step `page` "
            "up by one to reach every row exactly once."
        ),
    }
    return response, note


def truncate_payload(
    payload: Any,
    *,
    budget: int | None = None,
    hard_budget: int | None = None,
) -> tuple[Any, dict[str, Any] | None]:
    """Shrink ``payload`` to fit ``budget``. Returns ``(payload, note)``.

    Budgets are read from the module at call time, not bound as defaults, so a
    test can shrink them without manufacturing megabytes of fixtures.
    """
    budget = MAX_RESPONSE_BYTES if budget is None else budget
    hard_budget = HARD_RESPONSE_BYTES if hard_budget is None else hard_budget
    if json_size(payload) <= budget:
        return payload, None

    note: dict[str, Any] = {}

    payload, clamped_strings = clamp_strings(payload)
    if clamped_strings:
        note["long_fields_shortened"] = clamped_strings
    if json_size(payload) <= budget:
        return _attach(payload, note), note or None

    if isinstance(payload, list):
        total = len(payload)
        kept = _fit_items(payload, budget)
        note.update(
            {
                "returned": kept,
                "total": total,
                "hint": "Result truncated. Narrow the query or request a later page.",
            }
        )
        return payload[:kept], note

    if isinstance(payload, dict):
        key = _pick_list_key(payload)
        if key is not None:
            items = payload[key]
            overhead = json_size({k: v for k, v in payload.items() if k != key})
            kept = _fit_items(items, max(budget - overhead, 1024))
            note.update(
                {
                    "field": key,
                    "returned": kept,
                    "total": payload.get("total", len(items)),
                    "hint": (
                        "Result truncated to fit the response budget. Use `page`/`page_size` "
                        "or a narrower filter to see the rest."
                    ),
                }
            )
            if _is_int(payload.get("page")) and _is_int(payload.get("page_size")):
                # A page cut after the fetch: the rows past `kept` sit on no page,
                # so say that instead of pointing the model at paging.
                note["rows_cut_from_this_page"] = len(items) - kept
                note["hint"] = (
                    "This page was cut to fit the response budget and the cut rows are NOT on any "
                    "other page. Request a smaller `page_size` (at most `returned`) or a narrower "
                    "filter to see them."
                )
            payload = {**payload, key: items[:kept]}
            return _attach(payload, note), note

    # Nothing structural to slice — fall back to the hard guard.
    if json_size(payload) > hard_budget:
        note.update(
            {
                "returned": 0,
                "hint": "Response was too large to return. Narrow the query.",
                "original_bytes": json_size(payload),
            }
        )
        return {_TRUNCATION_KEY: note}, note
    return _attach(payload, note), note or None


def _attach(payload: Any, note: dict[str, Any]) -> Any:
    if note and isinstance(payload, dict):
        return {**payload, _TRUNCATION_KEY: note}
    return payload


def truncate_text(
    text: str,
    *,
    max_rows: int | None = None,
    max_bytes: int | None = None,
) -> tuple[str, dict[str, Any] | None]:
    """Trim a CSV/text body to a row budget, then to a byte budget."""
    max_rows = MAX_CSV_ROWS if max_rows is None else max_rows
    max_bytes = MAX_CSV_BYTES if max_bytes is None else max_bytes
    note: dict[str, Any] = {}
    lines = text.splitlines()
    if len(lines) > max_rows:
        note["returned_rows"] = max_rows
        note["total_rows"] = len(lines)
        lines = lines[:max_rows]
        text = "\n".join(lines)
    encoded = text.encode("utf-8")
    if len(encoded) > max_bytes:
        text = encoded[:max_bytes].decode("utf-8", errors="ignore")
        note["truncated_bytes"] = len(encoded)
    if note:
        note["hint"] = "Output truncated. Download the full file from the app."
        text = text + f"\n… [truncated: {note}]"
        return text, note
    return text, None
