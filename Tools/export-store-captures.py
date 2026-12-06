"""Export App Store images and optional fixed-viewport matchday verification captures."""

import json
import re
import shutil
import struct
import sys
from pathlib import Path


def attachments(node):
    if isinstance(node, dict):
        if "exportedFileName" in node:
            yield node
        for child in node.values():
            yield from attachments(child)
    elif isinstance(node, list):
        for child in node:
            yield from attachments(child)


def copy_screen(source, exported, name, output):
    pattern = re.compile(r"^" + re.escape(name) + r"(?:\.png)?(?:$|_[0-9]+[_-])", re.IGNORECASE)
    matches = set()
    for entry in exported:
        if any(pattern.match(str(entry.get(key, ""))) for key in ("suggestedHumanReadableName", "name", "exportedFileName")):
            path = (source / entry["exportedFileName"]).resolve()
            if not path.is_relative_to(source.resolve()):
                raise ValueError("Invalid xcresult attachment filename")
            matches.add(path)
    if len(matches) != 1:
        raise ValueError(f"Expected one {name} attachment, found {len(matches)}")
    path, = matches
    with path.open("rb") as image:
        header = image.read(24)
    if header[:8] != b"\x89PNG\r\n\x1a\n" or header[12:16] != b"IHDR":
        raise ValueError(f"{name} is not a PNG")
    width, height = struct.unpack(">II", header[16:24])
    if width < 900 or height < width:
        raise ValueError(f"Unexpected {name} dimensions: {width} × {height}")
    shutil.copyfile(path, output)
    print(f"{name}: {width} × {height}")


def main(source, destination, verification=None):
    record = json.loads((source / "manifest.json").read_text(encoding="utf-8"))
    exported = list(attachments(record))
    for tag in ("en-US", "zh-Hans", "ja"):
        folder = destination / tag
        folder.mkdir(parents=True, exist_ok=True)
        for screen in ("StorePitch", "StoreLineup", "StoreReport"):
            copy_screen(source, exported, f"{screen}-{tag}", folder / f"{screen}.png")
    if verification:
        verification.mkdir(parents=True, exist_ok=True)
        for name in ("Matchday-430", "Matchday-375", "RealReport-CAG-MIL", "MatchReplay-375",
                     "Formation-375", "ClubHub-375", "SeasonTable-375", "SeasonPower-375", "ReplayLibrary-375", "Flow-01-Club", "Flow-02-Matchday",
                     "Flow-03-Lineup", "Flow-04-Kickoff", "Flow-05-Match", "Flow-07-Substitution", "Flow-08-FullTime",
                     "SeasonSchedule-375", "FixtureReal-375", "FixtureSim-375", "Roster-375", "PlayerProfile-375",
                     "Settings-375", "SimReport-375", "RealReplay-375", "SeasonTable-JA-AX-375",
                     "Home-News-375", "Home-Open-News-375", "Home-Sparse-NewsOff-375", "Season-News-375",
                     "Home-Motion-Frames"):
            copy_screen(source, exported, name, verification / f"{name}.png")


if __name__ == "__main__":
    main(*(Path(argument) for argument in sys.argv[1:]))
