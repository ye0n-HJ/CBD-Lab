"""Create a clean source distribution using a reviewed list of paths."""

import argparse
from pathlib import Path
from tempfile import NamedTemporaryFile
from zipfile import ZIP_DEFLATED, ZipFile


ROOT = Path(__file__).resolve().parents[1]
FILES = (
    ".gitignore", "README.md", "README.ko.md", "CONTRIBUTING.md",
    "start-web.cmd", "web_server.py", "scripts/build_release.py",
    "cbd_lab/__init__.py", "cbd_lab/server.py", "cbd_lab/domain.py",
    "cbd_lab/providers.py", "cbd_lab/runtime.py", "cbd_lab/store.py",
    "web/index.html", "web/css/cbd.css", "web/css/cbd-conversation.css",
    "web/js/cbd.js", "web/js/cbd-config.js", "web/js/cbd-seed.js",
    "web/js/cbd-seed-data.js", "web/js/cbd-conversation.js",
    "tests/__init__.py", "tests/backend/__init__.py",
    "tests/backend/test_cbd_domain.py", "tests/backend/test_cbd_providers.py",
    "tests/backend/test_cbd_integration.py", "tests/backend/test_cbd_language.py",
    "tests/web/test_seed_editor.mjs", "tests/web/test_lab_editor.mjs",
    "tests/web/test_conversation_view.mjs",
    "labs/challenges/README.md", "labs/challenges/README.ko.md",
    "labs/community-labs/README.md", "labs/community-labs/README.ko.md",
)


def build(release=False):
    source_paths = list(FILES)
    license_path = ROOT / "LICENSE"
    if license_path.is_file() and license_path.read_text(encoding="utf-8").strip():
        source_paths.append("LICENSE")
    elif release:
        raise ValueError("Choose a project license and add a nonempty LICENSE before building a public release.")
    for name in source_paths:
        source = ROOT / name
        if not source.is_file() or not source.resolve().is_relative_to(ROOT):
            raise ValueError(f"Missing or out-of-project distribution file: {name}")

    output = ROOT / "dist"
    if output.resolve() != output:
        raise ValueError("Expected a dist directory within the project")
    output.mkdir(exist_ok=True)
    final = output / ("cbd-lab.zip" if release else "cbd-lab-preview.zip")
    # Keep the previous artifact intact until all source files have been read.
    with NamedTemporaryFile(dir=output, prefix="cbd-lab-", suffix=".tmp", delete=False) as temporary:
        temp_path = Path(temporary.name)
    try:
        with ZipFile(temp_path, "w", compression=ZIP_DEFLATED) as archive:
            for name in source_paths:
                archive.write(ROOT / name, f"cbd-lab/{name}")
        temp_path.replace(final)
    finally:
        temp_path.unlink(missing_ok=True)
    return final


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--release", action="store_true", help="Build a public release with the project license")
    options = parser.parse_args()
    try:
        print(build(options.release))
    except (OSError, ValueError) as exc:
        parser.exit(1, f"Build failed: {exc}\n")
