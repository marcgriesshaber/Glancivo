"""Hermes in-process read-only monitoring plugin; see docs/AGENTS.md.

No file/database reads, outbound requests, message inspection or event logging.
"""
import json
import os
import threading
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


class Meter:
    def __init__(self):
        self.lock = threading.Lock()
        self.active = set()
        self.pending = set()
        self.completed = 0
        self.activity = 0
        self.seen_task = set()
        self.started = False

    def begin(self, session_id=None, **_):
        if isinstance(session_id, str) and session_id:
            with self.lock:
                self.started = True
                self.active.add(session_id)

    def end(self, session_id=None, **_):
        with self.lock:
            self.active.discard(session_id)

    def request(self, request_id=None, **_):
        if isinstance(request_id, str) and request_id:
            with self.lock:
                self.pending.add(request_id)

    def resolved(self, request_id=None, **_):
        with self.lock:
            self.pending.discard(request_id)

    def tool(self, **_):
        with self.lock:
            self.activity += 1

    def task(self, task_id=None, **_):
        if isinstance(task_id, str) and task_id:
            with self.lock:
                if task_id not in self.seen_task:
                    self.seen_task.add(task_id)
                    self.completed += 1

    def snapshot(self):
        with self.lock:
            result = dict(version=1, observedAt=datetime.now(timezone.utc).isoformat(),
                          waiting=len(self.pending), completed=self.completed, activity=self.activity)
            # Until a lifecycle callback is observed, hook compatibility is unknown.
            if self.started:
                result['active'] = len(self.active)
            return result


def serve(meter, port):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_GET(self):
            if self.path != '/status':
                self.send_error(404)
                return
            body = json.dumps(meter.snapshot()).encode('ascii')
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    server = ThreadingHTTPServer(('127.0.0.1', port), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server


def register(ctx):
    meter = Meter()
    # Register only documented observer callbacks; never return directives.
    ctx.register_hook('pre_llm_call', meter.begin)
    ctx.register_hook('on_session_end', meter.end)
    ctx.register_hook('on_session_finalize', meter.end)
    ctx.register_hook('post_tool_call', meter.tool)
    ctx.register_hook('on_human_input_request', meter.request)
    ctx.register_hook('on_human_input_resolved', meter.resolved)
    ctx.register_hook('kanban_task_completed', meter.task)
    # Explicit non-secret configuration only; never inspect Hermes configuration.
    port = int(os.environ.get('HERMES_METER_PORT', '9477'))
    server = serve(meter, port)
    # Retain for process lifetime and facilitate clean shutdown by embedders.
    return server


if __name__ == '__main__':
    raise SystemExit('Load as a Hermes plugin; standalone mode has no real events.')
