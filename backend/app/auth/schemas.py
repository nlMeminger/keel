import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, model_validator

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


class RegisterRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8)
    name: str = Field(min_length=1)


class LoginRequest(BaseModel):
    email: EmailStr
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
