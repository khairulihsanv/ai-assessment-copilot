"""Opt-in ``?limit=&offset=`` for list endpoints.

Without ``limit`` a list returns every row, as before, so existing callers keep working. With it the
list returns one page and the ``X-Total-Count`` header carries the number of rows across all pages.
"""

from __future__ import annotations

from dataclasses import dataclass

from fastapi import Query, Response
from sqlalchemy.orm import Query as SAQuery

MAX_PAGE_SIZE = 500


@dataclass
class Page:
    limit: int | None
    offset: int


def page_params(
    limit: int | None = Query(None, ge=1, le=MAX_PAGE_SIZE, description="Rows per page; leave out for every row."),
    offset: int = Query(0, ge=0, description="Rows to skip; only with limit."),
) -> Page:
    return Page(limit=limit, offset=offset)


def apply_page(query: SAQuery, page: Page, response: Response) -> SAQuery:
    """Limit an ordered query to one page and report the total; returns it unchanged without a limit."""
    if page.limit is None:
        return query
    response.headers["X-Total-Count"] = str(query.order_by(None).count())
    return query.limit(page.limit).offset(page.offset)
