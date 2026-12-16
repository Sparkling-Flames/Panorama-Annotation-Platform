"""File selection shared by the repository checks."""

import shutil
import subprocess  # nosec B404
from collections.abc import Iterable
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]


def repository_files() -> list[Path]:
    git = shutil.which("git")
    if git is None:
        raise RuntimeError("git executable is required for the default repository scan")

    # Fixed arguments only. Explicit paths never reach Git.
    result = subprocess.run(  # nosec B603
        [git, "ls-files", "--cached", "--others", "--exclude-standard", "-z"],
        cwd=PROJECT_ROOT,
        capture_output=True,
        check=True,
    )
    return [
        PROJECT_ROOT / raw.decode("utf-8") for raw in result.stdout.split(b"\0") if raw
    ]


def expanded_files(targets: Iterable[Path]) -> list[Path]:
    files: list[Path] = []
    for target in targets:
        path = PROJECT_ROOT / target
        if path.is_dir():
            files.extend(item for item in path.rglob("*") if item.is_file())
        else:
            files.append(path)
    return files
