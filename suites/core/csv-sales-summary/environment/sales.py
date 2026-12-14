"""Sales CSV summarisation.

`summarize_csv` is the stub you must implement. `format_summary` below is
finished and correct — do not change its behaviour.
"""


def summarize_csv(path):
    """Summarise a sales CSV. See instruction.md for the full contract."""
    raise NotImplementedError("implement summarize_csv per instruction.md")


def format_summary(summary: dict) -> str:
    lines = [
        f"Total revenue: ${summary['total_revenue']:.2f} "
        f"({summary['row_count']} valid rows, {summary['invalid_rows']} invalid)"
    ]
    for product in sorted(summary["by_product"]):
        info = summary["by_product"][product]
        lines.append(f"{product}: ${info['revenue']:.2f} ({info['count']})")
    return "\n".join(lines) + "\n"
