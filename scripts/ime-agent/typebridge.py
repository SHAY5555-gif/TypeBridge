"""One local action for a controller of the active macOS mirror."""
import json
from pathlib import Path
import re
import subprocess
import time
import uuid

from typebridge_agent import Result, valid_text


def insert_text(text):
    """Dispatch one finished string. Never retry or synthesize keyboard events."""
    started = time.monotonic()

    def failed(status):
        return Result(uuid.uuid4().hex, status, round((time.monotonic() - started) * 1000, 2))

    if not valid_text(text):
        return failed("REJECTED")
    try:
        helper = Path(__file__).resolve().with_name("tb-insert-text")
        process = subprocess.run([str(helper)], input=text.encode("utf-8"), timeout=5,
                                 stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        data = json.loads(process.stdout)
        request = str(uuid.UUID(data["requestId"]))
        status = data["status"]
        if (not re.fullmatch(r"[A-Z_]{2,32}", status) or
                process.returncode != (0 if status == "COMMIT_ACCEPTED" else 1)):
            return failed("UNKNOWN")
        return Result(request, status, round((time.monotonic() - started) * 1000, 2))
    except (FileNotFoundError, PermissionError):
        return failed("UNAVAILABLE")
    except (OSError, subprocess.TimeoutExpired, KeyError, TypeError, ValueError, AttributeError):
        return failed("UNKNOWN")
