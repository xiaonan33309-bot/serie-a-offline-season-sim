"""Copy only the three named App Store capture attachments from an xcresult export."""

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


def main(source, destination):
    record = json.loads((source / "manifest.json").read_text(encoding="utf-8"))
    exported = list(attachments(record))
    destination.mkdir(parents=True, exist_ok=True)
    for name in ("StorePitch", "StoreLineup", "StoreReport"):
        pattern = re.compile(r"^" + name + r"(?:$|[. _-])", re.IGNORECASE)
        matches = set()
        for entry in exported:
            filename = entry["exportedFileName"]
            if any(pattern.match(str(entry.get(key, ""))) for key in ("suggestedHumanReadableName", "name", "exportedFileName")):
                path = (source / filename).resolve()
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
        shutil.copyfile(path, destination / f"{name}.png")
        print(f"{name}: {width} × {height}")


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
