"""Stock container. These per-item operations are correct — keep them working."""


class Inventory:
    def __init__(self, stock: dict[str, int] | None = None):
        self._stock = {sku: int(qty) for sku, qty in (stock or {}).items()}

    def available(self, sku: str) -> int:
        return self._stock.get(sku, 0)

    def reserve_one(self, sku: str, quantity: int) -> bool:
        if quantity <= 0:
            return False
        if self.available(sku) < quantity:
            return False
        self._stock[sku] -= quantity
        return True

    def release_one(self, sku: str, quantity: int) -> None:
        if quantity <= 0:
            return
        self._stock[sku] = self.available(sku) + quantity

    def snapshot(self) -> dict[str, int]:
        return dict(self._stock)
