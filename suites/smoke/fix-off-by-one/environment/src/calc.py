"""Page counting helpers."""


def page_count(total_items: int, per_page: int) -> int:
    # BUG: overcounts exact multiples, and says 0 items need a page.
    return (total_items + per_page) // per_page
