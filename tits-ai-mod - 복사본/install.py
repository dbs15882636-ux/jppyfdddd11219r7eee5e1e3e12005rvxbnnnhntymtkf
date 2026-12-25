#!/usr/bin/env python3
"""
TiTS AI Dialogue Mod — Thin-Patch Installer / Uninstaller / Status Tool.

Design rules:
- Patches ONLY 3 tiny Electron entry files: main.js, preload.js, index.html.
- NEVER modifies TiTS Webpack bundles (main.*.js, content_*.js, etc.), game assets, or vanilla save files.
- Creates byte-exact backups in <appDir>/.tits-ai-mod-backup/ + manifest.json idempotently.
- Uninstall restores byte-exact originals and removes tits-ai-mod/ cleanly.
- Works across TiTS updates as long as Electron's main.js, preload.js, and index.html exist.
"""

import argparse
import hashlib
import json
import shutil
import sys
from pathlib import Path

MOD_DIR_NAME = "tits-ai-mod"
BACKUP_DIR_NAME = ".tits-ai-mod-backup"
MARKER_START = "/* TITS_AI_MOD_START */"
MARKER_END = "/* TITS_AI_MOD_END */"
HTML_MARKER_START = "<!-- TITS_AI_MOD_START -->"
HTML_MARKER_END = "<!-- TITS_AI_MOD_END -->"

RENDERER_SCRIPTS = [
    "./tits-ai-mod/src/core/extension-registry.js",
    "./tits-ai-mod/src/core/condition-eval.js",
    "./tits-ai-mod/src/core/local-retrieval.js",
    "./tits-ai-mod/src/core/profile-compiler.js",
    "./tits-ai-mod/src/core/hypav3-engine.js",
    "./tits-ai-mod/src/core/wardrobe-store.js",
    "./tits-ai-mod/src/core/world-ledger.js",
    "./tits-ai-mod/src/core/risu-prompt-engine.js",
    "./tits-ai-mod/src/core/session-controller.js",
    "./tits-ai-mod/src/adapter/state-reader.js",
    "./tits-ai-mod/src/adapter/wardrobe-watcher.js",
    "./tits-ai-mod/src/adapter/scene-detector.js",
    "./tits-ai-mod/src/adapter/ui-adapter.js",
    "./tits-ai-mod/src/adapter/save-hook.js",
    "./tits-ai-mod/src/ui/hud-toolbar.js",
    "./tits-ai-mod/src/ui/chat-bar.js",
    "./tits-ai-mod/src/ui/wardrobe-drawer.js",
    "./tits-ai-mod/src/ui/ledger-drawer.js",
    "./tits-ai-mod/src/ui/inspector-modal.js",
    "./tits-ai-mod/src/ui/studio-modal.js",
    "./tits-ai-mod/src/adapter/bootstrap.js",
]

ENTRY_FILES = ("main.js", "preload.js", "index.html")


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
        if all((cand / rel).is_file() for rel in ENTRY_FILES):
            return cand
    raise FileNotFoundError(
        f"TiTS Electron 앱 폴더(main.js, preload.js, index.html)를 찾을 수 없습니다: {target}"
    )


def backup_originals(app_dir: Path) -> None:
    backup_dir = app_dir / BACKUP_DIR_NAME
    manifest_path = backup_dir / "manifest.json"
    if manifest_path.is_file():
        # Preserve pristine vanilla backups across idempotent reinstalls.
        return

    backup_dir.mkdir(parents=True, exist_ok=True)
    manifest = {"version": 1, "files": {}}
    for rel in ENTRY_FILES:
        src = app_dir / rel
        raw = src.read_bytes()
        (backup_dir / rel).write_bytes(raw)
        manifest["files"][rel] = {"sha256": sha256_bytes(raw), "size": len(raw)}
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")


def strip_block(text: str, start: str, end: str) -> str:
    while start in text and end in text:
        i = text.index(start)
        j = text.index(end, i) + len(end)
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
        f"  const __titsai = require(require('path').join(__dirname, '{MOD_DIR_NAME}', 'src', 'main', 'index.cjs'));\n"
        f"  app.whenReady().then(() => __titsai.registerTiTSAIMod(require('path').join(__dirname, '{MOD_DIR_NAME}')));\n"
        f"}} catch (__titsaiErr) {{\n"
        f"  console.error('[TiTS-AI-Mod] Main init failed:', __titsaiErr);\n"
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
        f"}} catch (__titsaiErr) {{\n"
        f"  console.error('[TiTS-AI-Mod] Preload bridge failed:', __titsaiErr);\n"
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

    src_dir = pkg_root / "src"
    if src_dir.is_dir():
        shutil.copytree(src_dir, dest_root / "src")
    if (pkg_root / "package.json").is_file():
        shutil.copy2(pkg_root / "package.json", dest_root / "package.json")

    dest_profiles = dest_root / "profiles"
    dest_profiles.mkdir(parents=True, exist_ok=True)
    profile_count = 0

    search_dirs = []
    if profiles_dir:
        search_dirs.append(profiles_dir)
    search_dirs.append(pkg_root / "profiles")

    for candidate_dir in search_dirs:
        if candidate_dir.is_dir():
            schema_file = candidate_dir / "_SCHEMA.md"
            if schema_file.is_file():
                shutil.copy2(schema_file, dest_profiles / "_SCHEMA.md")
            files = sorted(candidate_dir.glob("*.profile.json"))
            if files:
                for f in files:
                    shutil.copy2(f, dest_profiles / f.name)
                    profile_count += 1
                break

    return profile_count


def _read_game_version(app_dir: Path) -> str:
    pkg_json = app_dir / "package.json"
    if pkg_json.is_file():
        try:
            return json.loads(pkg_json.read_text(encoding="utf-8")).get("version", "unknown")
        except Exception:
            pass
    return "unknown"


def install(target: Path, profiles_dir: Path | None = None) -> dict:
    pkg_root = Path(__file__).resolve().parent
    app_dir = resolve_app_dir(target)

    backup_originals(app_dir)
    profile_count = copy_mod_payload(pkg_root, app_dir, profiles_dir)
    patch_main_js(app_dir)
    patch_preload_js(app_dir)
    patch_index_html(app_dir)

    return {
        "app_dir": str(app_dir),
        "game_version": _read_game_version(app_dir),
        "profiles_installed": profile_count,
        "scripts_injected": len(RENDERER_SCRIPTS),
    }


def uninstall(target: Path) -> dict:
    app_dir = resolve_app_dir(target)
    backup_dir = app_dir / BACKUP_DIR_NAME
    restored = []

    if backup_dir.is_dir():
        for rel in ENTRY_FILES:
            bak = backup_dir / rel
            if bak.is_file():
                (app_dir / rel).write_bytes(bak.read_bytes())
                restored.append(rel)
        shutil.rmtree(backup_dir)
    else:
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


def status(target: Path) -> dict:
    app_dir = resolve_app_dir(target)
    backup_dir = app_dir / BACKUP_DIR_NAME
    manifest_path = backup_dir / "manifest.json"
    mod_dir = app_dir / MOD_DIR_NAME

    patched = {
        "main.js": MARKER_START in (app_dir / "main.js").read_text(encoding="utf-8"),
        "preload.js": MARKER_START in (app_dir / "preload.js").read_text(encoding="utf-8"),
        "index.html": HTML_MARKER_START in (app_dir / "index.html").read_text(encoding="utf-8"),
    }

    backup_valid = False
    if manifest_path.is_file():
        try:
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            files = manifest.get("files", {})
            backup_valid = all(
                (backup_dir / rel).is_file()
                and sha256_bytes((backup_dir / rel).read_bytes()) == files.get(rel, {}).get("sha256")
                for rel in ENTRY_FILES
            )
        except Exception:
            backup_valid = False

    profile_count = 0
    if (mod_dir / "profiles").is_dir():
        profile_count = len(list((mod_dir / "profiles").glob("*.profile.json")))

    installed = mod_dir.is_dir() and all(patched.values())

    return {
        "app_dir": str(app_dir),
        "game_version": _read_game_version(app_dir),
        "installed": installed,
        "mod_dir_exists": mod_dir.is_dir(),
        "backup_exists": backup_dir.is_dir(),
        "backup_valid": backup_valid,
        "patched": patched,
        "profiles_installed": profile_count,
    }


def _prompt_action() -> str:
    print("TiTS AI Mod 설치 관리자를 시작합니다.")
    print("원하는 작업을 선택하세요:")
    print("  1) install   - TiTS AI 모드 설치 / 업데이트")
    print("  2) uninstall - TiTS AI 모드 제거 및 원본 복원")
    print("  3) status    - 현재 설치 상태 확인")
    try:
        choice = input("선택 (1/2/3 또는 install/uninstall/status) [1]: ").strip().lower()
    except EOFError:
        return "install"
    mapping = {
        "": "install",
        "1": "install",
        "install": "install",
        "2": "uninstall",
        "uninstall": "uninstall",
        "3": "status",
        "status": "status",
    }
    return mapping.get(choice, choice)


def _prompt_target(action: str) -> str:
    labels = {
        "install": "설치할",
        "uninstall": "모드를 제거할",
        "status": "상태를 확인할",
    }
    label = labels.get(action, "대상")
    print(f"TiTS 게임 폴더 경로를 입력하거나 폴더를 이 창에 드래그한 뒤 Enter를 누르세요 ({label} 폴더):")
    try:
        return input("> ").strip().strip('"').strip("'")
    except EOFError:
        return ""


def main() -> int:
    parser = argparse.ArgumentParser(description="Install, uninstall, or check status of TiTS AI Dialogue Mod.")
    parser.add_argument("action", nargs="?", choices=["install", "uninstall", "status"], default=None, help="Action to perform")
    parser.add_argument("target", nargs="?", default=None, help="Path to TiTS game folder (containing TiTS.exe or resources/app)")
    parser.add_argument("--profiles", help="Optional custom directory containing *.profile.json files", default=None)
    args = parser.parse_args()

    action = args.action
    if not action:
        action = _prompt_action()
        if action not in ("install", "uninstall", "status"):
            print(f"[ERROR] 알 수 없는 작업입니다: {action}", file=sys.stderr)
            return 1

    target_str = args.target
    if not target_str:
        target_str = _prompt_target(action)
        if not target_str:
            print("[취소] 경로가 입력되지 않았습니다.")
            return 1
    else:
        target_str = target_str.strip().strip('"').strip("'")

    try:
        if action == "install":
            res = install(Path(target_str), Path(args.profiles) if args.profiles else None)
            print(f"[OK] TiTS AI 모드를 설치했습니다: {res['app_dir']}")
            print(f"     감지된 TiTS 버전      : {res['game_version']}")
            print(f"     설치된 프로필 수      : {res['profiles_installed']}")
            print(f"     주입된 렌더러 스크립트: {res['scripts_injected']}")
            print("     바닐라 번들/세이브    : 미수정 (UNTOUCHED)")
            print("\n설치가 완료되었습니다! TiTS.exe 실행 후 F8(대화), F9(AI Studio)를 눌러 보세요.")
        elif action == "uninstall":
            res = uninstall(Path(target_str))
            print(f"[OK] TiTS AI 모드를 제거했습니다: {res['app_dir']}")
            print(f"     복원된 진입 파일      : {', '.join(res['restored'])}")
            print("\n모드가 깨끗하게 제거되고 원본 파일이 바이트 단위로 복원되었습니다.")
        else:
            res = status(Path(target_str))
            state_label = "설치됨 (INSTALLED)" if res["installed"] else "미설치 (NOT INSTALLED)"
            print(f"[STATUS] {state_label}")
            print(f"     앱 경로               : {res['app_dir']}")
            print(f"     TiTS 버전             : {res['game_version']}")
            print(f"     원본 백업 무결성      : {'유효 (VALID)' if res['backup_valid'] else '없음/불일치'}")
            print(f"     패치 상태             : main.js={res['patched']['main.js']}, preload.js={res['patched']['preload.js']}, index.html={res['patched']['index.html']}")
            print(f"     설치된 프로필 수      : {res['profiles_installed']}")
        return 0
    except Exception as exc:
        print(f"[ERROR] {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
