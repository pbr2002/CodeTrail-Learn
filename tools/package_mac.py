"""Package a verified Learn Code app for distribution to Apple Silicon Macs."""
import hashlib
from pathlib import Path
import plistlib
import subprocess
import sys
import zipfile


def main():
    if len(sys.argv) != 3:
        raise SystemExit("Usage: /usr/bin/python3 tools/package_mac.py APP OUTPUT_DIRECTORY")
    app = Path(sys.argv[1]).resolve(strict=True)
    output = Path(sys.argv[2]).resolve()
    with (app / "Contents/Info.plist").open("rb") as info:
        metadata = plistlib.load(info)
    if app.name != "Learn Code.app" or metadata.get("CFBundleIdentifier") != "io.github.pbr2002.CodeTrail":
        raise SystemExit("Expected a built Learn Code.app.")
    subprocess.run(["/usr/bin/codesign", "--verify", "--strict", str(app)], check=True)
    output.mkdir(parents=True, exist_ok=True)
    version = metadata["CFBundleShortVersionString"]
    archive = output / f"LearnCode-{version}-macOS-arm64.zip"
    subprocess.run(["/usr/bin/ditto", "-c", "-k", "--norsrc", "--keepParent", str(app), str(archive)], check=True)
    with zipfile.ZipFile(archive) as bundle:
        if bundle.testzip() or "Learn Code.app/Contents/Info.plist" not in bundle.namelist():
            raise SystemExit("Archive did not pass verification.")
    checksum = archive.with_suffix(".sha256")
    checksum.write_text(f"{hashlib.sha256(archive.read_bytes()).hexdigest()}  {archive.name}\n")
    print(archive)
    print(checksum)


if __name__ == "__main__":
    main()
