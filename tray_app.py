import ctypes
import os
import shutil
import subprocess
import sys
import threading
import time
import webbrowser
from pathlib import Path

import psutil
import pystray
from dotenv import load_dotenv
from PIL import Image, ImageDraw, ImageEnhance, ImageFont

# プロジェクトルートのパスを確定
BASE_DIR = Path(__file__).resolve().parent
SERVER_DIR = BASE_DIR / "packages" / "server"
WEB_DIR = BASE_DIR / "packages" / "web"
BIN_DIR = BASE_DIR / "node_modules" / ".bin"
TRAY_ICON_CANDIDATES = (
    WEB_DIR / "public" / "pwa-512x512.png",
    WEB_DIR / "public" / "favicon.png",
)

# .env を読み込んでホスト・ポート設定を取得
load_dotenv(BASE_DIR / ".env")
SERVER_HOST = os.getenv("SERVER_HOST", "100.88.57.78")
SERVER_PORT = int(os.getenv("SERVER_PORT", 8812))
WEB_HOST = os.getenv("WEB_HOST", "100.88.57.78")
WEB_PORT = int(os.getenv("WEB_PORT", 3812))

CREATE_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)


def acquire_single_instance_mutex():
    """多重起動を防止するためのWindows名前付きミューテックスを取得する"""
    if os.name != "nt":
        return None
    kernel32 = ctypes.windll.kernel32
    mutex = kernel32.CreateMutexW(None, False, "Local\\MajsoulTracker_Tray_Manager_Mutex")
    last_error = kernel32.GetLastError()
    if last_error == 183:  # ERROR_ALREADY_EXISTS
        return None
    return mutex


def _load_japanese_bold_font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    """Windows標準の太字日本語フォントを読み込む"""
    fonts_dir = Path(os.environ.get("WINDIR", "C:\\Windows")) / "Fonts"
    candidates = [
        fonts_dir / "meiryob.ttc",
        fonts_dir / "YuGothB.ttc",
        fonts_dir / "BIZ-UDGothicB.ttc",
        fonts_dir / "msgothic.ttc",
    ]
    for font_path in candidates:
        if font_path.exists():
            try:
                return ImageFont.truetype(str(font_path), size=size)
            except OSError:
                continue
    return ImageFont.load_default()


def _create_fallback_tray_icon(size: int, is_running: bool) -> Image.Image:
    """アイコン画像が見つからない場合のフォールバック（「和」アイコン）を描画する"""
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    bg_color = (165, 24, 30, 255) if is_running else (84, 84, 92, 255)
    draw.rounded_rectangle([0, 0, size - 1, size - 1], radius=12, fill=bg_color)

    char = "和"
    text_color = (255, 224, 120, 255) if is_running else (210, 210, 218, 255)
    font = _load_japanese_bold_font(42)
    bbox = draw.textbbox((0, 0), char, font=font, stroke_width=2)
    text_w = bbox[2] - bbox[0]
    text_h = bbox[3] - bbox[1]
    x = (size - text_w) / 2 - bbox[0]
    y = (size - text_h) / 2 - bbox[1]

    draw.text(
        (x, y),
        char,
        font=font,
        fill=text_color,
        stroke_width=2,
        stroke_fill=(90, 20, 18, 255) if is_running else (50, 50, 56, 255),
    )
    return img


def create_tray_icon(is_running: bool) -> Image.Image:
    """
    赤ベース和柄＋グラデーション「和」の専用タスクトレイアイコンを生成する
    - is_running=True : フルカラーの「和」アイコン
    - is_running=False: 彩度を落とした「和」アイコン＋右下にオレンジ色の一時停止バッジ
    """
    size = 64
    img: Image.Image | None = None

    for candidate in TRAY_ICON_CANDIDATES:
        if candidate.exists():
            try:
                with Image.open(candidate) as src:
                    img = src.convert("RGBA").resize((size, size), Image.Resampling.LANCZOS)
                break
            except OSError:
                continue

    if img is None:
        img = _create_fallback_tray_icon(size, is_running)
    elif not is_running:
        # 停止中は彩度と明度を落として稼働中と一目で区別できるようにする
        r, g, b, alpha = img.split()
        rgb = Image.merge("RGB", (r, g, b))
        rgb = ImageEnhance.Color(rgb).enhance(0.18)
        rgb = ImageEnhance.Brightness(rgb).enhance(0.85)
        img = Image.merge("RGBA", (*rgb.split(), alpha))

    # 停止中のみ右下にオレンジ色の一時停止バッジを表示
    if not is_running:
        draw = ImageDraw.Draw(img)
        badge_bbox = [38, 38, 62, 62]
        draw.ellipse(badge_bbox, fill=(245, 158, 11, 255), outline=(255, 255, 255, 255), width=2)
        draw.rectangle([46, 45, 48, 55], fill=(24, 24, 27, 255))
        draw.rectangle([52, 45, 54, 55], fill=(24, 24, 27, 255))

    return img


def _resolve_local_bin(name: str, extra_dirs: list[Path] | None = None) -> str:
    """node_modules/.bin 配下の実行ファイル（.cmd優先）を解決する"""
    candidates: list[Path] = []
    for d in extra_dirs or []:
        candidates.append(d / f"{name}.cmd")
        candidates.append(d / name)
    candidates.append(BIN_DIR / f"{name}.cmd")
    candidates.append(BIN_DIR / name)

    for path in candidates:
        if path.exists():
            return str(path)

    return shutil.which(f"{name}.cmd") or shutil.which(name) or f"{name}.cmd"


class ServerTrayManager:
    def __init__(self):
        self.backend_proc: subprocess.Popen | None = None
        self.frontend_proc: subprocess.Popen | None = None
        self.is_running: bool = False
        self.lock = threading.Lock()
        self.icon: pystray.Icon | None = None

    def _kill_process_tree(self, pid: int):
        """指定PIDとその子プロセス（tsx / Vite / Node子プロセス）を確実に終了する"""
        try:
            parent = psutil.Process(pid)
            children = parent.children(recursive=True)
            for child in children:
                try:
                    child.terminate()
                except psutil.NoSuchProcess:
                    pass
            parent.terminate()
            _, alive = psutil.wait_procs(children + [parent], timeout=3)
            for p in alive:
                try:
                    p.kill()
                except psutil.NoSuchProcess:
                    pass
        except psutil.NoSuchProcess:
            pass
        except Exception:
            # フォールバックとして taskkill /F /T を非表示実行
            subprocess.run(
                ["taskkill", "/F", "/T", "/PID", str(pid)],
                creationflags=CREATE_NO_WINDOW,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )

    def _kill_processes_on_ports(self, ports: list[int]):
        """指定ポートをListenしているプロセスがあればツリーごと終了する"""
        target_pids = set()
        try:
            for conn in psutil.net_connections(kind="inet"):
                if (
                    conn.status == psutil.CONN_LISTEN
                    and conn.laddr
                    and conn.laddr.port in ports
                    and conn.pid
                ):
                    target_pids.add(conn.pid)
        except Exception:
            pass

        for pid in target_pids:
            if pid != os.getpid():
                self._kill_process_tree(pid)

    def _build_child_env(self) -> dict[str, str]:
        """子プロセスに渡す環境変数を構築する（.env のホスト・ポート設定を確実に引き継ぐ）"""
        env = os.environ.copy()
        env["SERVER_HOST"] = SERVER_HOST
        env["SERVER_PORT"] = str(SERVER_PORT)
        env["WEB_HOST"] = WEB_HOST
        env["WEB_PORT"] = str(WEB_PORT)
        return env

    def start_servers(self):
        """バックエンド(Hono API)とフロントエンド(Vite)を非表示で起動する"""
        with self.lock:
            if self.is_running:
                return

            # 起動前にポート(8812/3812)に残っている古いプロセスがあれば掃除
            self._kill_processes_on_ports([SERVER_PORT, WEB_PORT])

            child_env = self._build_child_env()
            tsx_cmd = _resolve_local_bin("tsx", [SERVER_DIR / "node_modules" / ".bin"])
            vite_cmd = _resolve_local_bin("vite", [WEB_DIR / "node_modules" / ".bin"])

            # バックエンド起動 (tsx src/index.ts)
            self.backend_proc = subprocess.Popen(
                [tsx_cmd, "src/index.ts"],
                cwd=str(SERVER_DIR),
                env=child_env,
                creationflags=CREATE_NO_WINDOW,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )

            # フロントエンド起動 (vite --host <WEB_HOST> --port <WEB_PORT> --strictPort)
            self.frontend_proc = subprocess.Popen(
                [vite_cmd, "--host", WEB_HOST, "--port", str(WEB_PORT), "--strictPort"],
                cwd=str(WEB_DIR),
                env=child_env,
                creationflags=CREATE_NO_WINDOW,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )

            self.is_running = True
            self._update_tray_ui()

    def stop_servers(self):
        """常駐サーバーを停止してポートを解放する"""
        with self.lock:
            if self.backend_proc and self.backend_proc.poll() is None:
                self._kill_process_tree(self.backend_proc.pid)
            self.backend_proc = None

            if self.frontend_proc and self.frontend_proc.poll() is None:
                self._kill_process_tree(self.frontend_proc.pid)
            self.frontend_proc = None

            # 念のためポートを掴んでいる残存プロセスも解放
            self._kill_processes_on_ports([SERVER_PORT, WEB_PORT])

            self.is_running = False
            self._update_tray_ui()

    def restart_servers(self):
        """常駐サーバーを再起動する"""
        self.stop_servers()
        time.sleep(0.5)
        self.start_servers()

    def _update_tray_ui(self):
        """アイコン画像・ツールチップ・メニュー表示を最新状態に更新する"""
        if not self.icon:
            return
        self.icon.icon = create_tray_icon(self.is_running)
        status_str = "常駐稼働中" if self.is_running else "停止中"
        self.icon.title = f"majsoul-tracker - {status_str} ({SERVER_PORT} / {WEB_PORT})"
        self.icon.update_menu()

    # --- メニューアクション ---

    def on_open_browser(self, icon=None, item=None):
        url = f"http://{WEB_HOST}:{WEB_PORT}"
        webbrowser.open(url)

    def on_open_vscode(self, icon=None, item=None):
        code_cmd = shutil.which("code.cmd") or shutil.which("code")
        if not code_cmd:
            # 標準的なVS Codeインストールパスを探索
            local_app_data = os.environ.get("LOCALAPPDATA", "")
            candidate = Path(local_app_data) / "Programs" / "Microsoft VS Code" / "bin" / "code.cmd"
            if candidate.exists():
                code_cmd = str(candidate)

        if code_cmd:
            subprocess.Popen(
                [code_cmd, str(BASE_DIR)],
                cwd=str(BASE_DIR),
                creationflags=CREATE_NO_WINDOW,
            )
        else:
            os.startfile(str(BASE_DIR))

    def on_toggle_servers(self, icon=None, item=None):
        if self.is_running:
            threading.Thread(target=self.stop_servers, daemon=True).start()
        else:
            threading.Thread(target=self.start_servers, daemon=True).start()

    def on_restart_servers(self, icon=None, item=None):
        threading.Thread(target=self.restart_servers, daemon=True).start()

    def on_exit_tray(self, icon=None, item=None):
        self.stop_servers()
        if self.icon:
            self.icon.stop()

    def build_menu(self) -> pystray.Menu:
        return pystray.Menu(
            pystray.MenuItem(
                lambda item: (
                    f"● 状態: 常駐稼働中 ({SERVER_PORT} / {WEB_PORT})"
                    if self.is_running
                    else f"○ 状態: 停止中 ({SERVER_PORT} / {WEB_PORT})"
                ),
                None,
                enabled=False,
            ),
            pystray.Menu.SEPARATOR,
            pystray.MenuItem(
                f"🌐 ブラウザで開く ({WEB_HOST}:{WEB_PORT})",
                self.on_open_browser,
                default=True,
            ),
            pystray.MenuItem(
                "📁 プロジェクトフォルダをVS Codeで開く",
                self.on_open_vscode,
            ),
            pystray.Menu.SEPARATOR,
            pystray.MenuItem(
                lambda item: "⏸ 常駐を停止" if self.is_running else "▶ 常駐を再開",
                self.on_toggle_servers,
            ),
            pystray.MenuItem(
                "🔄 常駐サーバーを再起動",
                self.on_restart_servers,
            ),
            pystray.Menu.SEPARATOR,
            pystray.MenuItem(
                "❌ トレイから完全終了",
                self.on_exit_tray,
            ),
        )

    def run(self):
        self.icon = pystray.Icon(
            name="majsoul-tracker",
            icon=create_tray_icon(False),
            title=f"majsoul-tracker - 起動中 ({SERVER_PORT} / {WEB_PORT})",
            menu=self.build_menu(),
        )

        def setup(icon: pystray.Icon):
            icon.visible = True
            self.start_servers()

        self.icon.run(setup=setup)


if __name__ == "__main__":
    mutex = acquire_single_instance_mutex()
    if mutex is None:
        # 既にトレイアプリが起動している場合は二重起動せず終了
        sys.exit(0)

    manager = ServerTrayManager()
    manager.run()
