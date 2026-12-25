"""Unified launcher for ArogyaNav: Frontend (Vite), Backend (FastAPI), and AI/ML.

Note: In this repository, the AI/ML package (``ai/``) is mounted directly inside
the FastAPI backend (``/api/ai/*`` and ``/api/chat``) rather than running as a
separate server. This script starts FastAPI with ``PREWARM_AI=true`` so the ML
cost model and RapidOCR engine are warmed up at boot, starts the Vite frontend,
verifies readiness for all three layers (Backend, AI/ML, Frontend), and shuts
down all child process trees cleanly on Ctrl+C.

Usage:
    python start_service.py
    python start_service.py --open
    python start_service.py --check-only
    python start_service.py --no-reload --no-prewarm
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import signal
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import webbrowser
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent
BACKEND_DIR = ROOT_DIR / "backend"
FRONTEND_DIR = ROOT_DIR / "frontend"
AI_DIR = ROOT_DIR / "ai"
COST_MODEL_PATH = AI_DIR / "models" / "cost_model.joblib"
TRAIN_SCRIPT = AI_DIR / "train_cost_model.py"

IS_WINDOWS = os.name == "nt"


def _log(prefix: str, message: str) -> None:
    print(f"[{prefix}] {message}", flush=True)


def _find_backend_python() -> Path:
    candidates = [
        BACKEND_DIR / ".venv" / "Scripts" / "python.exe",
        BACKEND_DIR / ".venv" / "bin" / "python",
        ROOT_DIR / ".venv" / "Scripts" / "python.exe",
        ROOT_DIR / ".venv" / "bin" / "python",
    ]
    for path in candidates:
        if path.exists():
            return path
    return Path(sys.executable)


def _find_npm() -> str | None:
    if IS_WINDOWS:
        return shutil.which("npm.cmd") or shutil.which("npm")
    return shutil.which("npm")


def _is_port_in_use(host: str, port: int) -> bool:
    check_host = "127.0.0.1" if host in {"0.0.0.0", "::"} else host
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.settimeout(0.6)
        return sock.connect_ex((check_host, port)) == 0


def _http_get_json(url: str, timeout: float = 2.0) -> tuple[bool, dict | None]:
    req = urllib.request.Request(url, headers={"Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            try:
                return (200 <= resp.status < 400), json.loads(raw)
            except json.JSONDecodeError:
                return (200 <= resp.status < 400), None
    except (urllib.error.URLError, TimeoutError, OSError):
        return False, None


def _http_is_up(url: str, timeout: float = 2.0) -> bool:
    try:
        with urllib.request.urlopen(url, timeout=timeout) as resp:
            return 200 <= resp.status < 500
    except urllib.error.HTTPError as exc:
        return exc.code < 500
    except (urllib.error.URLError, TimeoutError, OSError):
        return False


def _stream_output(proc: subprocess.Popen[str], prefix: str) -> None:
    if proc.stdout is None:
        return
    try:
        for line in proc.stdout:
            text = line.rstrip("\r\n")
            if text:
                _log(prefix, text)
    except Exception:
        pass


def _terminate_process_tree(proc: subprocess.Popen[str], name: str) -> None:
    if proc.poll() is not None:
        return
    _log("LAUNCHER", f"Stopping {name} (PID {proc.pid})...")
    try:
        if IS_WINDOWS:
            subprocess.run(
                ["taskkill", "/PID", str(proc.pid), "/T", "/F"],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                check=False,
            )
        else:
            os.killpg(os.getpgid(proc.pid), signal.SIGTERM)
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
    except Exception:
        try:
            proc.terminate()
            proc.wait(timeout=5)
        except Exception:
            try:
                proc.kill()
            except Exception:
                pass


def _run_preflight(
    args: argparse.Namespace,
    backend_python: Path,
    npm_path: str | None,
) -> list[str]:
    errors: list[str] = []

    if not args.skip_backend:
        if not BACKEND_DIR.exists():
            errors.append(f"Backend directory not found: {BACKEND_DIR}")
        if not backend_python.exists():
            errors.append(f"Backend Python not found: {backend_python}")
        if _is_port_in_use(args.host, args.backend_port):
            errors.append(
                f"Backend port {args.backend_port} is already in use on {args.host}. "
                "Stop the existing process or pass --backend-port."
            )
        if not (BACKEND_DIR / ".env").exists():
            _log(
                "WARN",
                "backend/.env not found — copy backend/.env.example to configure DB/Auth/LLM keys. "
                "Offline fallbacks will still run.",
            )

    if not args.skip_ai:
        if not AI_DIR.exists():
            errors.append(f"AI directory not found: {AI_DIR}")
        elif not COST_MODEL_PATH.exists():
            _log(
                "WARN",
                f"ML cost model missing ({COST_MODEL_PATH.relative_to(ROOT_DIR)}). "
                "Run with --train-ai to train it before boot.",
            )

    if not args.skip_frontend:
        if not FRONTEND_DIR.exists():
            errors.append(f"Frontend directory not found: {FRONTEND_DIR}")
        if npm_path is None:
            errors.append("npm was not found on PATH. Install Node.js 18+ to run the frontend.")
        elif not (FRONTEND_DIR / "node_modules").exists():
            errors.append(
                "frontend/node_modules not found. Run 'npm install' inside frontend/ first."
            )
        if _is_port_in_use(args.host, args.frontend_port):
            errors.append(
                f"Frontend port {args.frontend_port} is already in use on {args.host}. "
                "Stop the existing process or pass --frontend-port."
            )
        if not (FRONTEND_DIR / ".env").exists():
            _log(
                "WARN",
                "frontend/.env not found — copy frontend/.env.example to configure Firebase Auth.",
            )

    if not args.skip_backend and not args.skip_frontend and args.backend_port != 8000:
        _log(
            "WARN",
            f"Backend port is {args.backend_port}, but frontend/vite.config.js proxies "
            "/api, /health, and /data to http://127.0.0.1:8000.",
        )

    return errors


def _train_ai_model(backend_python: Path) -> int:
    if not TRAIN_SCRIPT.exists():
        _log("AI", f"Training script not found: {TRAIN_SCRIPT}")
        return 1
    _log("AI", f"Training ML cost model with {backend_python} ...")
    res = subprocess.run(
        [str(backend_python), str(TRAIN_SCRIPT)],
        cwd=str(ROOT_DIR),
        check=False,
    )
    if res.returncode != 0:
        _log("AI", f"Model training failed with exit code {res.returncode}.")
    else:
        _log("AI", "ML cost model trained successfully.")
    return res.returncode


def _monitor_readiness(
    args: argparse.Namespace,
    stop_event: threading.Event,
) -> None:
    probe_host = "127.0.0.1" if args.host in {"0.0.0.0", "::"} else args.host
    backend_url = f"http://{probe_host}:{args.backend_port}"
    frontend_url = f"http://{probe_host}:{args.frontend_port}"

    backend_ready = args.skip_backend
    ai_ready = args.skip_backend or args.skip_ai
    frontend_ready = args.skip_frontend

    deadline = time.monotonic() + 90.0
    while not stop_event.is_set() and time.monotonic() < deadline:
        if not backend_ready:
            ok, payload = _http_get_json(f"{backend_url}/health")
            if ok:
                backend_ready = True
                db_state = None
                if isinstance(payload, dict) and isinstance(payload.get("data"), dict):
                    db_state = payload["data"].get("db_connected")
                _log("READY", f"Backend API is up at {backend_url} (db_connected={db_state})")

        if backend_ready and not ai_ready:
            ok, payload = _http_get_json(f"{backend_url}/api/ai/health", timeout=4.0)
            if ok:
                ai_ready = True
                ai_summary = "ready"
                if isinstance(payload, dict) and isinstance(payload.get("data"), dict):
                    data = payload["data"]
                    model_ok = data.get("cost_model_loaded")
                    ocr_info = data.get("ocr")
                    ocr_ok = ocr_info.get("available") if isinstance(ocr_info, dict) else ocr_info
                    ai_summary = f"cost_model_loaded={model_ok}, ocr={ocr_ok}"
                _log("READY", f"AI/ML endpoints are up at {backend_url}/api/ai/health ({ai_summary})")

        if not frontend_ready and _http_is_up(frontend_url):
            frontend_ready = True
            _log("READY", f"Frontend UI is up at {frontend_url}")

        if backend_ready and ai_ready and frontend_ready:
            print("", flush=True)
            print("=" * 68, flush=True)
            print("  ArogyaNav services are running (press Ctrl+C to stop all):", flush=True)
            if not args.skip_frontend:
                print(f"    Frontend UI : {frontend_url}", flush=True)
            if not args.skip_backend:
                print(f"    Backend API : {backend_url}", flush=True)
                print(f"    API Docs    : {backend_url}/docs", flush=True)
                if not args.skip_ai:
                    print(f"    AI/ML Health: {backend_url}/api/ai/health", flush=True)
            print("=" * 68, flush=True)
            print("", flush=True)
            if args.open and not args.skip_frontend:
                try:
                    webbrowser.open(frontend_url)
                except Exception:
                    pass
            return

        stop_event.wait(0.8)

    if not stop_event.is_set():
        missing = []
        if not backend_ready:
            missing.append("backend")
        if not ai_ready:
            missing.append("ai")
        if not frontend_ready:
            missing.append("frontend")
        if missing:
            _log("WARN", f"Timed out waiting for readiness check on: {', '.join(missing)}")


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Start ArogyaNav Frontend (Vite), Backend (FastAPI), and AI/ML together."
    )
    parser.add_argument("--host", default="127.0.0.1", help="Bind host (default: 127.0.0.1)")
    parser.add_argument("--backend-port", type=int, default=8000, help="FastAPI port (default: 8000)")
    parser.add_argument("--frontend-port", type=int, default=5173, help="Vite port (default: 5173)")
    parser.add_argument("--no-reload", action="store_true", help="Disable uvicorn auto-reload")
    parser.add_argument(
        "--no-prewarm",
        action="store_true",
        help="Skip pre-warming the ML cost model and RapidOCR at backend startup",
    )
    parser.add_argument("--skip-ai", action="store_true", help="Skip AI pre-warm and AI health check")
    parser.add_argument("--skip-backend", action="store_true", help="Do not start the FastAPI backend")
    parser.add_argument("--skip-frontend", action="store_true", help="Do not start the Vite frontend")
    parser.add_argument("--train-ai", action="store_true", help="Retrain ai/models/cost_model.joblib first")
    parser.add_argument("--open", action="store_true", help="Open the frontend URL in your default browser")
    parser.add_argument("--check-only", action="store_true", help="Run preflight checks and exit")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)

    if args.skip_backend and args.skip_frontend:
        _log("ERROR", "Nothing to start: both --skip-backend and --skip-frontend were set.")
        return 1

    backend_python = _find_backend_python()
    npm_path = _find_npm()

    _log("LAUNCHER", f"Repo root      : {ROOT_DIR}")
    if not args.skip_backend:
        _log("LAUNCHER", f"Backend Python : {backend_python}")
    if not args.skip_frontend:
        _log("LAUNCHER", f"npm executable : {npm_path or 'MISSING'}")
    if not args.skip_backend and not args.skip_ai:
        _log(
            "LAUNCHER",
            f"AI/ML runtime  : mounted inside FastAPI (/api/ai/*, /api/chat), "
            f"prewarm={'off' if args.no_prewarm else 'on'}",
        )

    errors = _run_preflight(args, backend_python, npm_path)
    if errors:
        for err in errors:
            _log("ERROR", err)
        return 1

    if args.check_only:
        _log("LAUNCHER", "Preflight checks passed. Exiting (--check-only).")
        return 0

    if args.train_ai and not args.skip_ai:
        rc = _train_ai_model(backend_python)
        if rc != 0:
            return rc

    procs: list[tuple[str, subprocess.Popen[str]]] = []
    threads: list[threading.Thread] = []
    stop_event = threading.Event()
    shutting_down = threading.Event()

    def _request_shutdown(signum: int | None = None, _frame=None) -> None:
        if shutting_down.is_set():
            return
        shutting_down.set()
        stop_event.set()
        if signum is not None:
            _log("LAUNCHER", f"Received signal {signum}; shutting down all services...")

    signal.signal(signal.SIGINT, _request_shutdown)
    if hasattr(signal, "SIGTERM"):
        signal.signal(signal.SIGTERM, _request_shutdown)

    popen_kwargs: dict = {
        "stdout": subprocess.PIPE,
        "stderr": subprocess.STDOUT,
        "text": True,
        "encoding": "utf-8",
        "errors": "replace",
        "bufsize": 1,
    }
    if IS_WINDOWS:
        popen_kwargs["creationflags"] = subprocess.CREATE_NEW_PROCESS_GROUP
    else:
        popen_kwargs["start_new_session"] = True

    try:
        if not args.skip_backend:
            backend_cmd = [
                str(backend_python),
                "-m",
                "uvicorn",
                "app.main:app",
                "--host",
                args.host,
                "--port",
                str(args.backend_port),
            ]
            if not args.no_reload:
                backend_cmd.append("--reload")

            backend_env = os.environ.copy()
            backend_env["PYTHONUNBUFFERED"] = "1"
            backend_env["PREWARM_AI"] = (
                "false" if (args.no_prewarm or args.skip_ai) else "true"
            )

            _log("BACKEND", f"Starting: {' '.join(backend_cmd)}")
            backend_proc = subprocess.Popen(
                backend_cmd,
                cwd=str(BACKEND_DIR),
                env=backend_env,
                **popen_kwargs,
            )
            procs.append(("backend", backend_proc))
            t = threading.Thread(
                target=_stream_output,
                args=(backend_proc, "BACKEND"),
                daemon=True,
            )
            t.start()
            threads.append(t)

        if not args.skip_frontend:
            assert npm_path is not None
            frontend_cmd = [
                npm_path,
                "run",
                "dev",
                "--",
                "--host",
                args.host,
                "--port",
                str(args.frontend_port),
            ]
            _log("FRONTEND", f"Starting: {' '.join(frontend_cmd)}")
            frontend_proc = subprocess.Popen(
                frontend_cmd,
                cwd=str(FRONTEND_DIR),
                env=os.environ.copy(),
                **popen_kwargs,
            )
            procs.append(("frontend", frontend_proc))
            t = threading.Thread(
                target=_stream_output,
                args=(frontend_proc, "FRONTEND"),
                daemon=True,
            )
            t.start()
            threads.append(t)

        readiness_thread = threading.Thread(
            target=_monitor_readiness,
            args=(args, stop_event),
            daemon=True,
        )
        readiness_thread.start()

        exit_code = 0
        while not shutting_down.is_set():
            for name, proc in procs:
                code = proc.poll()
                if code is not None:
                    _log("ERROR", f"{name} exited unexpectedly with code {code}.")
                    exit_code = code if code != 0 else 1
                    _request_shutdown()
                    break
            time.sleep(0.4)
        return exit_code

    except KeyboardInterrupt:
        _request_shutdown()
        return 0
    finally:
        stop_event.set()
        for name, proc in reversed(procs):
            _terminate_process_tree(proc, name)
        for t in threads:
            t.join(timeout=1.5)
        _log("LAUNCHER", "All services stopped.")


if __name__ == "__main__":
    raise SystemExit(main())
