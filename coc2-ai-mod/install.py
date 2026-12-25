#!/usr/bin/env python3
"""
CoC2 AI Dialogue Mod — Standalone Version-Independent Installer / Uninstaller.

Design rules:
- Patches ONLY 3 tiny Electron entry files: main.js, preload.js, index.html.
- NEVER modifies CoC2 Webpack bundles, game assets, or vanilla save files.
- Creates byte-exact backups in <appDir>/.coc2-ai-mod-backup/ before patching.
- Uninstall restores byte-exact originals and removes coc2-ai-mod/ cleanly.
- No hardcoded CoC2 version lock: works across future CoC2 updates as long as
  Electron's main.js, preload.js, and index.html exist.
"""

import argparse
import hashlib
import json
import os
import shutil
import sys
from pathlib import Path

MOD_DIR_NAME = "coc2-ai-mod"
BACKUP_DIR_NAME = ".coc2-ai-mod-backup"
MARKER_START = "/* COC2_AI_MOD_START */"
MARKER_END = "/* COC2_AI_MOD_END */"
HTML_MARKER_START = "<!-- COC2_AI_MOD_START -->"
HTML_MARKER_END = "<!-- COC2_AI_MOD_END -->"

RENDERER_SCRIPTS = [
    "./coc2-ai-mod/src/core/condition-eval.js",
    "./coc2-ai-mod/src/core/profile-compiler.js",
    "./coc2-ai-mod/src/core/underfort-map.js",
    "./coc2-ai-mod/src/core/resident-store.js",
    "./coc2-ai-mod/src/core/world-ledger.js",
    "./coc2-ai-mod/src/core/world-sim.js",
    "./coc2-ai-mod/src/core/memory-store.js",
    "./coc2-ai-mod/src/core/prompt-builder.js",
    "./coc2-ai-mod/src/core/session-controller.js",
    "./coc2-ai-mod/src/adapter/state-reader.js",
    "./coc2-ai-mod/src/adapter/ui-adapter.js",
    "./coc2-ai-mod/src/adapter/scene-detector.js",
    "./coc2-ai-mod/src/adapter/underfort-adapter.js",
    "./coc2-ai-mod/src/adapter/world-sim-adapter.js",
    "./coc2-ai-mod/src/adapter/stat-overlay.js",
    "./coc2-ai-mod/src/adapter/save-hook.js",
    "./coc2-ai-mod/src/ui/chat-overlay.js",
    "./coc2-ai-mod/src/ui/settings-modal.js",
    "./coc2-ai-mod/src/adapter/bootstrap.js",
]


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def resolve_app_dir(target: Path) -> Path:
    target = target.resolve()
    candidates = [
        target / "resources" / "app",
        target / "app",
        target,
    ]
    for cand in candidates:
        if (cand / "main.js").is_file() and (cand / "preload.js").is_file() and (cand / "index.html").is_file():
            return cand
    raise FileNotFoundError(
        f"Could not locate CoC2 Electron app directory (main.js, preload.js, index.html) under: {target}"
    )


def backup_originals(app_dir: Path) -> None:
    backup_dir = app_dir / BACKUP_DIR_NAME
    manifest_path = backup_dir / "manifest.json"
    if manifest_path.is_file():
        # Already backed up from a previous install; preserve the pristine vanilla backups!
        return

    backup_dir.mkdir(parents=True, exist_ok=True)
    manifest = {"files": {}}
    for rel in ("main.js", "preload.js", "index.html"):
        src = app_dir / rel
        raw = src.read_bytes()
        (backup_dir / rel).write_bytes(raw)
        manifest["files"][rel] = {"sha256": sha256_bytes(raw), "size": len(raw)}
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")


def strip_block(text: str, start: str, end: str) -> str:
    while start in text and end in text:
        i = text.index(start)
        j = text.index(end, i) + len(end)
        # Also trim one trailing newline if present
        if j < len(text) and text[j : j + 2] == "\r\n":
            j += 2
        elif j < len(text) and text[j] == "\n":
            j += 1
        text = text[:i] + text[j:]
    return text


def patch_main_js(app_dir: Path) -> None:
    p = app_dir / "main.js"
    text = strip_block(p.read_text(encoding="utf-8"), MARKER_START, MARKER_END)
    snippet = (
        f"\n{MARKER_START}\n"
        f"try {{\n"
        f"  const __coc2ai = require(require('path').join(__dirname, '{MOD_DIR_NAME}', 'src', 'main', 'index.cjs'));\n"
        f"  app.whenReady().then(() => __coc2ai.registerCoc2AIMod(require('path').join(__dirname, '{MOD_DIR_NAME}')));\n"
        f"}} catch (__coc2aiErr) {{\n"
        f"  console.error('[CoC2-AI-Mod] Main init failed:', __coc2aiErr);\n"
        f"}}\n"
        f"{MARKER_END}\n"
    )
    p.write_text(text.rstrip() + "\n" + snippet, encoding="utf-8")


def patch_preload_js(app_dir: Path) -> None:
    p = app_dir / "preload.js"
    text = strip_block(p.read_text(encoding="utf-8"), MARKER_START, MARKER_END)
    snippet = (
        f"\n{MARKER_START}\n"
        f"try {{\n"
        f"  require('./{MOD_DIR_NAME}/src/preload/bridge.cjs');\n"
        f"}} catch (__coc2aiErr) {{\n"
        f"  console.error('[CoC2-AI-Mod] Preload bridge failed:', __coc2aiErr);\n"
        f"}}\n"
        f"{MARKER_END}\n"
    )
    p.write_text(text.rstrip() + "\n" + snippet, encoding="utf-8")


def patch_index_html(app_dir: Path) -> None:
    p = app_dir / "index.html"
    text = strip_block(p.read_text(encoding="utf-8"), HTML_MARKER_START, HTML_MARKER_END)
    tags = "".join(f'<script defer="defer" src="{src}"></script>' for src in RENDERER_SCRIPTS)
    block = f"{HTML_MARKER_START}{tags}{HTML_MARKER_END}"
    if "</body>" in text:
        text = text.replace("</body>", f"{block}</body>", 1)
    else:
        text = text + "\n" + block
    p.write_text(text, encoding="utf-8")


def copy_mod_payload(pkg_root: Path, app_dir: Path, profiles_dir: Path | None) -> int:
    dest_root = app_dir / MOD_DIR_NAME
    if dest_root.exists():
        shutil.rmtree(dest_root)
    dest_root.mkdir(parents=True, exist_ok=True)

    shutil.copytree(pkg_root / "src", dest_root / "src")
    if (pkg_root / "package.json").is_file():
        shutil.copy2(pkg_root / "package.json", dest_root / "package.json")

    # Copy bundled character profiles
    dest_profiles = dest_root / "profiles"
    dest_profiles.mkdir(parents=True, exist_ok=True)
    profile_count = 0

    search_dirs = []
    if profiles_dir:
        search_dirs.append(profiles_dir)
    search_dirs.append(pkg_root / "profiles")
    search_dirs.append(pkg_root.parent / "캐릭터 프로필")

    for src_dir in search_dirs:
        if src_dir.is_dir():
            files = sorted(src_dir.glob("*.profile.json"))
            if files:
                for f in files:
                    shutil.copy2(f, dest_profiles / f.name)
                    profile_count += 1
                break

    return profile_count


def install(target: Path, profiles_dir: Path | None = None) -> dict:
    pkg_root = Path(__file__).resolve().parent
    app_dir = resolve_app_dir(target)

    backup_originals(app_dir)
    profile_count = copy_mod_payload(pkg_root, app_dir, profiles_dir)
    patch_main_js(app_dir)
    patch_preload_js(app_dir)
    patch_index_html(app_dir)

    game_version = "unknown"
    pkg_json = app_dir / "package.json"
    if pkg_json.is_file():
        try:
            game_version = json.loads(pkg_json.read_text(encoding="utf-8")).get("version", "unknown")
        except Exception:
            pass

    return {
        "app_dir": str(app_dir),
        "game_version": game_version,
        "profiles_installed": profile_count,
    }


def uninstall(target: Path) -> dict:
    app_dir = resolve_app_dir(target)
    backup_dir = app_dir / BACKUP_DIR_NAME
    restored = []

    if backup_dir.is_dir():
        for rel in ("main.js", "preload.js", "index.html"):
            bak = backup_dir / rel
            if bak.is_file():
                (app_dir / rel).write_bytes(bak.read_bytes())
                restored.append(rel)
        shutil.rmtree(backup_dir)
    else:
        # Fallback: strip markers if backup folder is missing
        for rel, s, e in (
            ("main.js", MARKER_START, MARKER_END),
            ("preload.js", MARKER_START, MARKER_END),
            ("index.html", HTML_MARKER_START, HTML_MARKER_END),
        ):
            p = app_dir / rel
            if p.is_file():
                p.write_text(strip_block(p.read_text(encoding="utf-8"), s, e), encoding="utf-8")
                restored.append(rel)

    dest_root = app_dir / MOD_DIR_NAME
    if dest_root.exists():
        shutil.rmtree(dest_root)

    return {"app_dir": str(app_dir), "restored": restored}


def main() -> int:
    parser = argparse.ArgumentParser(description="Install or uninstall CoC2 AI Dialogue Mod.")
    parser.add_argument("action", choices=["install", "uninstall"], help="Action to perform")
    parser.add_argument("target", nargs="?", default=None, help="Path to CoC2 game folder (containing CoC II.exe or resources/app)")
    parser.add_argument("--profiles", help="Optional custom directory containing *.profile.json files", default=None)
    args = parser.parse_args()

    target_str = args.target
    if not target_str:
        label = "설치할" if args.action == "install" else "모드를 제거할"
        print(f"CoC2 게임 폴더 경로를 입력하거나 폴더를 이 창에 드래그한 뒤 Enter를 누르세요 ({label} 폴더):")
        try:
            target_str = input("> ").strip().strip('"').strip("'")
        except EOFError:
            target_str = ""
        if not target_str:
            print("[취소] 경로가 입력되지 않았습니다.")
            return 1
    else:
        target_str = target_str.strip().strip('"').strip("'")

    try:
        if args.action == "install":
            res = install(Path(target_str), Path(args.profiles) if args.profiles else None)
            print(f"[OK] Installed CoC2 AI Dialogue Mod into: {res['app_dir']}")
            print(f"     Detected CoC2 version : {res['game_version']}")
            print(f"     Character profiles    : {res['profiles_installed']}")
            print("     Vanilla bundles/saves : UNTOUCHED")
            print("\n설치가 완료되었습니다! CoC II.exe 실행 후 F8(대화), F9(설정)을 눌러 보세요.")
        else:
            res = uninstall(Path(target_str))
            print(f"[OK] Uninstalled CoC2 AI Dialogue Mod from: {res['app_dir']}")
            print(f"     Restored entry files  : {', '.join(res['restored'])}")
            print("\n모드가 깨끗하게 제거되고 원본 파일이 복원되었습니다.")
        return 0
    except Exception as exc:
        print(f"[ERROR] {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
