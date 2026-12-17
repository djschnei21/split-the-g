"""Stable CV failures. The message is the reason code and nothing from the photo."""


class CvError(Exception):
    def __init__(self, status_code: int, reason_code: str) -> None:
        super().__init__(reason_code)
        self.status_code = status_code
        self.reason_code = reason_code


class ContractError(CvError):
    """Model output or manifest does not match the pinned detector contract."""

    def __init__(self) -> None:
        super().__init__(503, "CV_UNAVAILABLE")
