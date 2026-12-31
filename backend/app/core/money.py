from decimal import Decimal


def format_usd(amount: Decimal) -> str:
    """Turns an amount into display text, e.g. Decimal("-1234.5") into "-$1,234.50". For text the
    backend writes itself, such as notifications; API responses keep plain decimals. Matches the
    frontend's lib/format-currency.ts."""
    cents = round(amount, 2)
    # Checked after rounding, so an amount that rounds to zero never shows as "-$0.00".
    sign = "-" if cents < 0 else ""
    return f"{sign}${abs(cents):,.2f}"
