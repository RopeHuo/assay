"""Order-level reservation. Buggy: no aggregation, no atomicity."""


def reserve_order(inventory, lines: list[tuple[str, int]]) -> bool:
    for sku, quantity in lines:
        if quantity <= 0:
            return False
        if not inventory.reserve_one(sku, quantity):
            return False
    return True
