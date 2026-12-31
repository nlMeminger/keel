import uuid
from datetime import datetime
from typing import Annotated, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    EmailStr,
    Field,
    StringConstraints,
    model_validator,
)

# Keep in sync with frontend/src/lib/dashboard-layout.ts's DASHBOARD_TILE_IDS — duplicated by
# convention, same as ACCOUNT_TYPES/account-types.ts (SPEC.md §5).
DASHBOARD_TILE_IDS = frozenset(
    {
        "net_worth",
        "net_worth_change",
        "inflow",
        "outflow",
        "credit_score",
        "budgets",
        "recent_transactions",
    }
)

# A valid username, trimmed and lowercased: 3 to 30 letters, numbers, ".", "_" or "-", starting
# with a letter or number. The pattern allows capitals because pydantic checks it before
# lowercasing. "@" stays disallowed so a username can never be mistaken for an email at login.
# Keep in sync with frontend/src/features/auth/UsernameInput.tsx.
Username = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True, to_lower=True, pattern=r"^[A-Za-z0-9][A-Za-z0-9._-]{2,29}$"
    ),
]


class RegisterRequest(BaseModel):
    email: EmailStr
    username: Username | None = None
    password: str = Field(min_length=8)
    name: str = Field(min_length=1)


class LoginRequest(BaseModel):
    # An email or a username. Not format-checked here, so that a malformed one gets the same
    # 401 as an unknown one instead of a validation error.
    identifier: Annotated[str, StringConstraints(strip_whitespace=True, max_length=320)]
    password: str


class DashboardTileConfig(BaseModel):
    id: str
    visible: bool = True
    size: Literal["normal", "wide"] = "normal"

    @model_validator(mode="after")
    def _validate_id(self) -> "DashboardTileConfig":
        if self.id not in DASHBOARD_TILE_IDS:
            raise ValueError(f"Unknown dashboard tile id: {self.id!r}")
        return self


class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password: str = Field(min_length=8)


class MeUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1)
    username: Username | None = None
    timezone: str | None = None
    dashboard_layout: list[DashboardTileConfig] | None = None

    @model_validator(mode="after")
    def _validate_unique_tile_ids(self) -> "MeUpdateRequest":
        if self.dashboard_layout is not None:
            ids = [tile.id for tile in self.dashboard_layout]
            if len(ids) != len(set(ids)):
                raise ValueError("dashboard_layout has duplicate tile ids")
        return self


class UserPublic(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    email: str
    username: str | None
    name: str
    timezone: str
    role: str
    status: str
    must_change_password: bool
    dashboard_layout: list[DashboardTileConfig] | None
    created_at: datetime


class AccessTokenData(BaseModel):
    access_token: str
    token_type: str = "bearer"


class LoginResponseData(AccessTokenData):
    user: UserPublic


class SessionPublic(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    created_at: datetime
    last_used_at: datetime | None
    user_agent: str | None
    is_current: bool
