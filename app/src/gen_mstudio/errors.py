"""Expected, actionable failures shared by application and transports."""
from dataclasses import dataclass, field
from typing import Any


@dataclass
class AppError(Exception):
    message: str
    code: str = "invalid_request"
    status: int = 400
    details: dict[str, Any] = field(default_factory=dict)

    def __str__(self) -> str:
        return self.message


def require(condition: object, message: str, code: str = "invalid_request", status: int = 400) -> None:
    if not condition:
        raise AppError(message, code, status)
