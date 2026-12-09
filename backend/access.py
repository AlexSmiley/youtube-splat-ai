"""Access control for job submission on a GPU worker.

Submitting a job costs GPU time and disk, so POST requests to /jobs* need either:
  * the X-Access-Key header matching WORKER_ACCESS_KEY (at least 16 characters), or
  * no WORKER_ACCESS_KEY, and a request from this machine (or ALLOW_UNAUTHENTICATED=true,
    which Docker Compose sets because it only publishes the port on 127.0.0.1).
Job status and model downloads stay readable by job ID, which is a random 128-bit value.
"""

import os
import secrets

from starlette.responses import JSONResponse

LOCAL_CLIENTS = {"127.0.0.1", "::1", "localhost", "testclient"}


def denial(method: str, path: str, headers, client_host: str | None):
    """Return (status, message) when the request must be refused, otherwise None."""
    if method != "POST" or not path.startswith("/jobs"):
        return None
    key = os.getenv("WORKER_ACCESS_KEY", "")
    if key:
        if len(key) < 16:
            return 503, "WORKER_ACCESS_KEY must be at least 16 characters"
        supplied = headers.get("x-access-key", "")
        if not secrets.compare_digest(supplied.encode(), key.encode()):
            return 401, "A valid X-Access-Key header is required"
        return None
    if os.getenv("ALLOW_UNAUTHENTICATED", "").lower() == "true" or client_host in LOCAL_CLIENTS:
        return None
    return 403, "Set WORKER_ACCESS_KEY on the worker to accept jobs from other machines"


class AccessMiddleware:
    """Pure ASGI middleware, so refused uploads are rejected before the body is read."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http":
            headers = {
                k.decode("latin-1").lower(): v.decode("latin-1")
                for k, v in scope.get("headers", [])
            }
            client = scope.get("client")
            refused = denial(scope["method"], scope["path"], headers, client[0] if client else None)
            if refused:
                await JSONResponse({"detail": refused[1]}, status_code=refused[0])(
                    scope, receive, send
                )
                return
        await self.app(scope, receive, send)
