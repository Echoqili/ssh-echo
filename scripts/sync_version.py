#!/usr/bin/env python3
"""Version sync script for SSH ECHO.

Usage:
    python scripts/sync_version.py x.x.x [--no-commit] [--no-tag] [--dry-run]

Updates the version in:
    - VERSION
    - package.json
    - src-tauri/Cargo.toml
    - src-tauri/Cargo.lock ([[package]] name = "ssh-echo")
    - src-tauri/tauri.conf.json

After version files are updated, it optionally creates a git commit and
annotated tag, then pushes to all configured remotes.

Options:
    --no-commit  Skip git commit creation
    --no-tag     Skip git tag creation
    --dry-run    Show what would be changed without writing files
"""

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent

FILES = {
    "VERSION": {"type": "plain"},
    "package.json": {"type": "json", "key": "version"},
    "src-tauri/Cargo.toml": {"type": "toml", "key": "version"},
    "src-tauri/Cargo.lock": {"type": "cargo-lock", "package": "ssh-echo"},
    "src-tauri/tauri.conf.json": {"type": "json", "key": "version"},
}


def run_git(args, cwd=ROOT, check=True):
    result = subprocess.run(
        ["git", *args], cwd=cwd, capture_output=True, text=True
    )
    if check and result.returncode != 0:
        raise RuntimeError(f"git {' '.join(args)} failed: {result.stderr.strip()}")
    return result


def update_plain(filepath: Path, version: str, dry_run: bool = False) -> bool:
    if dry_run:
        print(f"  [DRY-RUN] Would update {filepath.relative_to(ROOT)} -> {version}")
        return True
    filepath.write_text(version + "\n", encoding="utf-8")
    return True


def update_json(filepath: Path, version: str, key: str, dry_run: bool = False) -> bool:
    text = filepath.read_text(encoding="utf-8")
    data = json.loads(text)
    if key not in data:
        print(f"  [WARN] Key '{key}' not found in {filepath.name}")
        return False
    old = data[key]
    if old == version:
        print(f"  [OK] {filepath.relative_to(ROOT)} already at {version}")
        return True
    if dry_run:
        print(f"  [DRY-RUN] Would update {filepath.relative_to(ROOT)}: {old} -> {version}")
        return True
    data[key] = version
    filepath.write_text(
        json.dumps(data, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    return True


def update_toml(filepath: Path, version: str, key: str, dry_run: bool = False) -> bool:
    text = filepath.read_text(encoding="utf-8")
    # Match: version = "x.y.z" at start of line under [package]
    pattern = rf'^(\[{re.escape(key)}\]|\[package\][^\[]*?)^({re.escape(key)} = "[\d.]+"?)'
    # Simpler: match key = "x.y.z" at line start
    pattern = rf'^({re.escape(key)} = ")([\d.]+)(")'
    matches = list(re.finditer(pattern, text, flags=re.MULTILINE))
    if not matches:
        print(f"  [WARN] Pattern not found in {filepath.name}")
        return False
    if dry_run:
        print(f"  [DRY-RUN] Would update {filepath.relative_to(ROOT)}: {matches[0].group(2)} -> {version}")
        return True
    text = re.sub(pattern, rf'\g<1>{version}\g<3>', text, count=1, flags=re.MULTILINE)
    filepath.write_text(text, encoding="utf-8")
    return True


def update_cargo_lock(
    filepath: Path, version: str, package: str = "ssh-echo", dry_run: bool = False
) -> bool:
    """Update only the version of the workspace package entry in Cargo.lock."""
    text = filepath.read_text(encoding="utf-8")
    pattern = re.compile(
        r'(^\[\[package\]\]\r?\nname = "'
        + re.escape(package)
        + r'"\r?\nversion = ")([\d.]+)(")',
        flags=re.MULTILINE,
    )
    matches = list(pattern.finditer(text))
    if len(matches) != 1:
        print(
            f"  [WARN] Expected exactly one [[package]] entry for {package!r} in "
            f"{filepath.name}, found {len(matches)}"
        )
        return False
    old = matches[0].group(2)
    if old == version:
        print(f"  [OK] {filepath.relative_to(ROOT)} already at {version}")
        return True
    if dry_run:
        print(f"  [DRY-RUN] Would update {filepath.relative_to(ROOT)}: {old} -> {version}")
        return True
    filepath.write_text(pattern.sub(rf"\g<1>{version}\g<3>", text, count=1), encoding="utf-8")
    return True


def sync_version(version: str, dry_run: bool = False) -> bool:
    if not re.match(r"^\d+\.\d+\.\d+$", version):
        print(f"[ERROR] Invalid version format: {version!r} (expected x.y.z)")
        return False

    all_ok = True
    for rel_path, meta in FILES.items():
        path = ROOT / rel_path
        print(f"Updating {path.relative_to(ROOT)} ...")
        if meta["type"] == "plain":
            all_ok &= update_plain(path, version, dry_run)
        elif meta["type"] == "json":
            all_ok &= update_json(path, version, meta["key"], dry_run)
        elif meta["type"] == "toml":
            all_ok &= update_toml(path, version, meta["key"], dry_run)
        elif meta["type"] == "cargo-lock":
            all_ok &= update_cargo_lock(path, version, meta["package"], dry_run)

    if all_ok:
        print(f"\n[OK] All version files updated to {version}")
    else:
        print(f"\n[WARN] Some files had issues (see above)")
    return all_ok


def git_commit_version(version: str, dry_run: bool = False) -> bool:
    commit_msg = f"chore(v{version}): bump version"
    files_to_add = list(FILES.keys())

    if dry_run:
        print(f"[DRY-RUN] git add {' '.join(files_to_add)}")
        print(f"[DRY-RUN] git commit -m '{commit_msg}'")
        return True

    status = run_git(["status", "--porcelain"], check=False)
    if not status.stdout.strip():
        print("[WARN] No changes to commit")
        return True

    run_git(["add", *files_to_add])
    run_git(["commit", "-m", commit_msg])
    print(f"[OK] git commit created: {commit_msg}")

    remotes = run_git(["remote"], check=False).stdout.strip().splitlines()
    all_ok = True
    for remote in remotes:
        result = run_git(["push", remote, "HEAD"], check=False)
        if result.returncode == 0:
            print(f"[OK] Commit pushed to {remote}")
        else:
            print(f"[ERROR] Push to {remote} failed: {result.stderr.strip()}")
            all_ok = False
    return all_ok


def create_git_tag(version: str, dry_run: bool = False) -> bool:
    tag_name = f"v{version}"
    tag_message = f"SSH ECHO v{version}"

    if dry_run:
        print(f"[DRY-RUN] git tag -a {tag_name} -m '{tag_message}'")
        return True

    run_git(["tag", "-a", tag_name, "-m", tag_message])
    print(f"[OK] git tag {tag_name} created")

    remotes = run_git(["remote"], check=False).stdout.strip().splitlines()
    all_ok = True
    for remote in remotes:
        result = run_git(["push", remote, tag_name], check=False)
        if result.returncode == 0:
            print(f"[OK] Tag {tag_name} pushed to {remote}")
        else:
            print(f"[ERROR] Push tag to {remote} failed: {result.stderr.strip()}")
            all_ok = False
    return all_ok


def main():
    parser = argparse.ArgumentParser(
        description="Sync version across all SSH ECHO project files and auto commit/tag.",
        epilog="Example: python scripts/sync_version.py 1.1.0",
    )
    parser.add_argument("version", help="Version number in x.y.z format")
    parser.add_argument(
        "--no-commit", action="store_true",
        help="Skip git commit creation (default: auto-commit and push)",
    )
    parser.add_argument(
        "--no-tag", action="store_true",
        help="Skip git tag creation (default: auto-create and push tag)",
    )
    parser.add_argument(
        "--dry-run", action="store_true",
        help="Show what would be changed without writing files",
    )
    args = parser.parse_args()

    version = args.version.strip()
    success = sync_version(version, dry_run=args.dry_run)
    if not success:
        sys.exit(1)

    if not args.no_commit:
        print("\nCreating git commit ...")
        if not git_commit_version(version, dry_run=args.dry_run):
            print("[WARN] Git commit failed")
            sys.exit(1)

    if not args.no_tag:
        print("\nCreating git tag ...")
        if not create_git_tag(version, dry_run=args.dry_run):
            print("[WARN] Git tag creation/push failed")
            sys.exit(1)

    sys.exit(0)


if __name__ == "__main__":
    main()
