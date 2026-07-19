#!/usr/bin/env bash
set -euo pipefail

# Build and locally install SSH ECHO from source.
#
# Usage:
#   ./scripts/build-and-install.sh [x.y.z] [--skip-tests] [--clean] [--no-install]
#
# Steps:
#   1. Resolve version from VERSION file or first argument.
#   2. Sync version across project files via sync_version.py.
#   3. Run unit/E2E tests (unless --skip-tests).
#   4. Run Tauri release build.
#   5. Locate installer and launch it (unless --no-install).

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VERSION=""
SKIP_TESTS=false
CLEAN=false
NO_INSTALL=false

for arg in "$@"; do
    case "$arg" in
        --skip-tests) SKIP_TESTS=true ;;
        --clean) CLEAN=true ;;
        --no-install) NO_INSTALL=true ;;
        -h|--help)
            echo "Usage: $0 [x.y.z] [--skip-tests] [--clean] [--no-install]"
            exit 0
            ;;
        *)
            if [[ "$arg" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
                VERSION="$arg"
            else
                echo "Unknown argument: $arg" >&2
                exit 1
            fi
            ;;
    esac
done

if [[ -z "$VERSION" ]]; then
    VERSION="$(cat "$ROOT/VERSION" | tr -d '[:space:]')"
fi

echo ""
echo "==> Building SSH ECHO v$VERSION"

if [[ "$CLEAN" == true ]]; then
    echo ""
    echo "==> Cleaning previous release build artifacts"
    rm -rf "$ROOT/src-tauri/target/release" "$ROOT/dist"
fi

if [[ "$SKIP_TESTS" != true ]]; then
    echo ""
    echo "==> Running tests"
    npm run test:unit
    npx playwright test
else
    echo "  Skipping tests (--skip-tests)"
fi

echo ""
echo "==> Syncing version to $VERSION"
python3 "$ROOT/scripts/sync_version.py" "$VERSION" --no-commit --no-tag

echo ""
echo "==> Building Tauri release bundle"
npm run tauri:build

BUNDLE_DIR="$ROOT/src-tauri/target/release/bundle"
if [[ ! -d "$BUNDLE_DIR" ]]; then
    echo "Bundle directory not found: $BUNDLE_DIR" >&2
    exit 1
fi

INSTALLER=""
OS="$(uname -s)"

case "$OS" in
    Linux*)
        for ext in AppImage deb; do
            dir="$BUNDLE_DIR/$ext"
            if [[ -d "$dir" ]]; then
                INSTALLER="$(find "$dir" -maxdepth 1 -type f -name "*.$ext" -print -quit)"
                [[ -n "$INSTALLER" ]] && break
            fi
        done
        ;;
    Darwin*)
        DMG_DIR="$BUNDLE_DIR/dmg"
        if [[ -d "$DMG_DIR" ]]; then
            INSTALLER="$(find "$DMG_DIR" -maxdepth 1 -type f -name '*.dmg' -print -quit)"
        fi
        ;;
    MINGW*|CYGWIN*|MSYS*|Windows_NT)
        MSI_DIR="$BUNDLE_DIR/msi"
        if [[ -d "$MSI_DIR" ]]; then
            INSTALLER="$(find "$MSI_DIR" -maxdepth 1 -type f -name '*.msi' -print -quit)"
        fi
        ;;
    *)
        echo "Unsupported OS: $OS" >&2
        exit 1
        ;;
esac

if [[ -z "$INSTALLER" ]]; then
    echo "No installer found in $BUNDLE_DIR" >&2
    exit 1
fi

echo ""
echo "==> Installer generated"
echo "  $INSTALLER"

if [[ "$NO_INSTALL" == true ]]; then
    echo ""
    echo "  Build complete. Install manually with: $INSTALLER"
    exit 0
fi

echo ""
echo "==> Launching installer"
case "$OS" in
    Linux*)
        if [[ "$INSTALLER" == *.AppImage ]]; then
            "$INSTALLER"
        else
            echo "  Install with: sudo dpkg -i $INSTALLER"
        fi
        ;;
    Darwin*)
        open "$INSTALLER"
        ;;
    MINGW*|CYGWIN*|MSYS*|Windows_NT)
        msiexec /i "$INSTALLER" /passive
        ;;
esac

echo ""
echo "==> Done"