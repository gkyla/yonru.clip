"""Filesystem helpers for Windows-safe atomic directory deletion."""

from __future__ import annotations

import os
import shutil
import time
import uuid
from typing import Any, Callable, Sequence

DELETING_DIR_PREFIX = ".deleting-"


def safe_rmtree_dir(
    target_dir: str | os.PathLike[str],
    *,
    on_before_delete: Callable[[str], Any] | None = None,
    retry_delays: Sequence[float] = (0.05, 0.1, 0.2, 0.35),
) -> bool:
    """Remove a directory safely on Windows without leaving partial deletions.

    Stages the directory with a short sibling rename first so NTFS rejects the
    rename cleanly while any child file is locked, leaving all sibling files
    untouched on failure. Retries briefly after invoking ``on_before_delete``.
    """
    target_path = os.path.abspath(os.fspath(target_dir))
    if not os.path.exists(target_path):
        return False

    if on_before_delete is not None:
        on_before_delete(target_path)

    parent_dir = os.path.dirname(target_path)
    staging_path = os.path.join(parent_dir, f"{DELETING_DIR_PREFIX}{uuid.uuid4().hex[:12]}")

    # Phase A: atomic staging rename keeps the original folder intact if any file is locked.
    for attempt in range(len(retry_delays) + 1):
        try:
            os.rename(target_path, staging_path)
            break
        except FileNotFoundError:
            return False
        except PermissionError:
            if attempt >= len(retry_delays):
                raise
            if on_before_delete is not None:
                on_before_delete(target_path)
            time.sleep(retry_delays[attempt])

    # Phase B: remove the staged directory, rolling back best-effort if still locked.
    for attempt in range(len(retry_delays) + 1):
        try:
            shutil.rmtree(staging_path)
            return True
        except FileNotFoundError:
            return True
        except PermissionError:
            if attempt >= len(retry_delays):
                if os.path.exists(staging_path) and not os.path.exists(target_path):
                    try:
                        os.rename(staging_path, target_path)
                    except OSError:
                        pass
                raise
            if on_before_delete is not None:
                on_before_delete(staging_path)
                on_before_delete(target_path)
            time.sleep(retry_delays[attempt])

    return True
