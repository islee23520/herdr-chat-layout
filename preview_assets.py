"""Install the pinned browser modules without a Node/npm dependency."""
import base64
import hashlib
import io
import tarfile
import urllib.request
from pathlib import Path

URL = "https://registry.npmjs.org/three/-/three-0.180.0.tgz"
INTEGRITY = "o+qycAMZrh+TsE01GqWUxUIKR1AL0S8pq7zDkYOQw8GqfX8b8VoCKYUoHbhiX5j+7hr8XsuHDVU6+gkQJQKg9w=="
FILES = [
    "LICENSE", "build/three.module.js", "build/three.core.js",
    "examples/jsm/controls/OrbitControls.js", "examples/jsm/loaders/GLTFLoader.js",
    "examples/jsm/loaders/FBXLoader.js", "examples/jsm/utils/BufferGeometryUtils.js",
    "examples/jsm/curves/NURBSCurve.js", "examples/jsm/curves/NURBSUtils.js",
    "examples/jsm/libs/fflate.module.js",
]


def install_three(dest: Path) -> None:
    with urllib.request.urlopen(URL, timeout=60) as res:
        data = res.read(32 << 20)
    if hashlib.sha512(data).digest() != base64.b64decode(INTEGRITY):
        raise ValueError("Unexpected Three.js package digest")
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as package:
        for name in FILES:
            member = package.getmember("package/" + name)
            if not member.isfile():
                raise ValueError(name)
            target = dest / "three" / name
            target.parent.mkdir(parents=True, exist_ok=True)
            with package.extractfile(member) as src:
                target.write_bytes(src.read())
