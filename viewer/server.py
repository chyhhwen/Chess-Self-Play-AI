"""即時畫面：只讀 runs/<名稱>/live.json，用 Server-Sent Events 推給瀏覽器。

    python viewer/server.py                 # 看 runs/ 底下最近更新的那個
    python viewer/server.py --run random --port 8080

只聽 127.0.0.1。棋盤、貓貓棋子直接讀 chess 網站專案的檔案（config.toml 的 chess_site），不複製。
只用 Python 標準函式庫。
"""
import argparse
import sys
import time
import tomllib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HERE = Path(__file__).resolve().parent
# 只開放網站專案的這幾個資料夾（不會讀到 .git 之類的）
SITE_DIRS = ("js", "vendor", "pieces", "css")
TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
}
POLL = 0.1        # 秒：多久看一次 live.json 有沒有變
KEEPALIVE = 15    # 秒


def site_path(arg: str | None) -> Path:
    if arg:
        return Path(arg).resolve()
    conf = tomllib.loads((ROOT / "config.toml").read_text(encoding="utf-8"))
    return (ROOT / conf["chess_site"]).resolve()


def latest_run() -> Path | None:
    runs = [p for p in (ROOT / "runs").glob("*/live.json")]
    return max(runs, key=lambda p: p.stat().st_mtime).parent if runs else None


def inside(base: Path, rel: str) -> Path | None:
    p = (base / rel).resolve()
    return p if p.is_file() and p.is_relative_to(base) else None


def make_handler(site: Path, live: Path):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, fmt, *args):   # 不要每個請求都印一行
            pass

        def do_GET(self):
            path = self.path.split("?", 1)[0]
            if path == "/events":
                return self.events()
            if path == "/":
                file = HERE / "index.html"
            elif path.startswith("/viewer/"):
                file = inside(HERE, path[len("/viewer/"):])
            elif path.startswith("/site/") and path[len("/site/"):].split("/", 1)[0] in SITE_DIRS:
                file = inside(site, path[len("/site/"):])
            else:
                file = None
            if file is None or file.suffix not in TYPES:
                self.send_error(404)
                return
            body = file.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", TYPES[file.suffix])
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def events(self):
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            seen, quiet = None, time.monotonic()
            try:
                while True:
                    try:
                        stamp = live.stat().st_mtime_ns
                        if stamp != seen:
                            data = live.read_text(encoding="utf-8")
                            seen = stamp
                            self.wfile.write(f"data: {data}\n\n".encode())
                            self.wfile.flush()
                            quiet = time.monotonic()
                    except (FileNotFoundError, PermissionError):
                        pass   # 還沒開始寫，或 Windows 上剛好在改名
                    if time.monotonic() - quiet > KEEPALIVE:
                        self.wfile.write(b": keepalive\n\n")
                        self.wfile.flush()
                        quiet = time.monotonic()
                    time.sleep(POLL)
            except (BrokenPipeError, ConnectionResetError):
                pass   # 瀏覽器關了

    return Handler


def main() -> None:
    ap = argparse.ArgumentParser(description="自我對弈即時畫面")
    ap.add_argument("--run", help="runs/ 底下的名稱，不給就用最近更新的")
    ap.add_argument("--port", type=int, default=8080)
    ap.add_argument("--site", help="chess 網站專案的路徑，不給就讀 config.toml")
    args = ap.parse_args()

    site = site_path(args.site)
    if not (site / "js" / "board.js").is_file():
        sys.exit(f"找不到 {site / 'js' / 'board.js'}：config.toml 的 chess_site 要指到 chess 網站專案")
    run = ROOT / "runs" / args.run if args.run else latest_run()
    if run is None:
        sys.exit("runs/ 底下還沒有任何 live.json：先跑 python train.py 或 python selfplay.py")
    server = ThreadingHTTPServer(("127.0.0.1", args.port), make_handler(site, run / "live.json"))
    server.daemon_threads = True
    print(f"看 {run.relative_to(ROOT)}，網站檔案來自 {site}")
    print(f"http://127.0.0.1:{args.port}/")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
