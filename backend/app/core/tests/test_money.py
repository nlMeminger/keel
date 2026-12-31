from decimal import Decimal

import pytest

from app.core.money import format_usd


@pytest.mark.parametrize(
    ("amount", "expected"),
    [
        ("12345.67", "$12,345.67"),
        ("5000", "$5,000.00"),
        ("-15.99", "-$15.99"),
        ("1234567.89", "$1,234,567.89"),
        ("0", "$0.00"),
        ("-0.00", "$0.00"),
        ("-0.001", "$0.00"),
    ],
)
def test_format_usd(amount: str, expected: str) -> None:
    assert format_usd(Decimal(amount)) == expected
