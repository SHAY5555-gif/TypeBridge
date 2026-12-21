"""Local, opt-in Android IME input for an agent that owns a USB mirror.

Open one Agent per mirror before accepting text. Only the mirror may declare
which window has focus. Nothing here changes the IME, taps, pastes or submits.
"""
import base64
import re
import hmac
import select
import socket
import threading
import time
import uuid
from dataclasses import dataclass

PREVIEW = "com.typebridge.mobile.preview"
PACKAGE = "com.typebridge.mobile"
READY = "READY"


class Unavailable(Exception):
    """A bounded status code, never a device name, command output or user text."""


def _read(sock, count):
    data = bytearray()
    while len(data) < count:
        chunk = sock.recv(count - len(data))
        if not chunk:
            raise Unavailable("DISCONNECTED")
        data.extend(chunk)
    return bytes(data)


class Adb:
    """Use the running local ADB server. Pin every stream to one transport ID."""

    def __init__(self, port=5037):
        self.port = port

    def _connect(self, *services):
        stream = socket.create_connection(("127.0.0.1", self.port), timeout=3)
        try:
            stream.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
            for service in services:
                data = service.encode("ascii")
                stream.sendall(b"%04x" % len(data) + data)
                if _read(stream, 4) != b"OKAY":
                    raise Unavailable("DISCONNECTED")
            return stream
        except BaseException:
            stream.close()
            raise

    def usb(self, serial=None):
        with self._connect("host:devices-l") as stream:
            rows = _read(stream, int(_read(stream, 4), 16)).decode().splitlines()
        return select_usb(rows, serial)

    def pipe(self, transport, command, prefix="exec:"):
        if not re.fullmatch(r"[0-9]+", transport):
            raise Unavailable("AMBIGUOUS_TARGET")
        return self._connect("host:transport-id:" + transport, prefix + command)

    def get(self, transport, command):
        with self.pipe(transport, command) as stream:
            with stream.makefile("rb") as output:
                return output.readline(240).strip().decode("ascii")


def select_usb(rows, serial=None):
    devices = []
    for line in rows:
        parts = line.split()
        if len(parts) < 3 or parts[1] != "device" or (serial is not None and parts[0] != serial):
            continue
        ids = [p[13:] for p in parts if p.startswith("transport_id:")]
        if any(p.startswith("usb:") for p in parts) and len(ids) == 1 and ids[0].isdigit():
            devices.append(ids[0])
    if len(devices) != 1:
        raise Unavailable("AMBIGUOUS_TARGET" if devices else "NO_USB_TARGET")
    return devices[0]


@dataclass(frozen=True)
class Result:
    request_id: str
    status: str
    elapsed_ms: float


def valid_text(text):
    return (isinstance(text, str) and 0 < len(text) <= 8192
            and not re.search(r"[\x00-\x1f\x7f-\x9f\ud800-\udfff\u2028\u2029]", text)
            and len(text.encode("utf-16-le")) <= 16384)


class Agent:
    """One USB mirror, one authenticated session, at most one write in flight."""

    def __init__(self, serial=None, *, preview=True, adb=None, on_state=None):
        self.adb = adb or Adb()
        self._on_state = on_state
        self._lock = threading.Lock()
        self._status = threading.Condition()
        self._last = None
        self._sequence = 0
        self._seen = set()
        self._editor = (0, "DISCONNECTED")
        self._closed = False
        self._stream = None
        self._lines = None
        self._thread = None
        try:
            self._open(serial, PREVIEW if preview else PACKAGE)
        except (Unavailable, OSError, ValueError) as err:
            self.close()
            if isinstance(err, Unavailable):
                raise
            raise Unavailable("DISCONNECTED") from None

    def _open(self, serial, package):
        adb = self.adb
        transport = adb.usb(serial)
        user = adb.get(transport, "am get-current-user")
        if not user.isdigit():
            raise Unavailable("NO_EDITOR")
        selected = adb.get(transport, f"settings --user {user} get secure default_input_method")
        if selected != package + "/app.typebridge.BridgeKeyboard":
            raise Unavailable("IME_NOT_ACTIVE")
        cmd = f"content read --user {user} --uri content://{package}.ime.agent/session"
        with adb.pipe(transport, cmd) as ticket, ticket.makefile("rb") as output:
            tokens = output.readline(180).strip().split()
            if len(tokens) != 4 or tokens[0] != b"TB1":
                detail = output.readline(160)
                for code in (b"AGENT_DISABLED", b"SESSION_BUSY"):
                    if code in detail:
                        raise Unavailable(code.decode())
                raise Unavailable("UNAVAILABLE")
        _, name, phone, host = tokens
        if not re.fullmatch(rb"tb-[a-f0-9-]{36}", name) or any(
                not re.fullmatch(rb"[a-f0-9-]{36}", part) for part in (phone, host)):
            raise Unavailable("UNAVAILABLE")
        self._stream = adb.pipe(transport, name.decode(), "localabstract:")
        self._lines = self._stream.makefile("rb")
        if not hmac.compare_digest(self._lines.readline(64), phone + b"\n"):
            raise Unavailable("UNAVAILABLE")
        self._stream.sendall(host + b"\n")
        self._state(self._lines.readline(96).split())
        self._stream.settimeout(12)
        if self._on_state:
            self._on_state(*self._editor)
        self._thread = threading.Thread(target=self._listen, daemon=True)
        self._thread.start()

    def _state(self, fields):
        if len(fields) != 3 or fields[0] != b"STATE" or fields[2] not in (
                b"READY", b"SENSITIVE_FIELD", b"COMPOSING_BUSY", b"NO_EDITOR", b"FOCUS_CHANGED"):
            raise Unavailable("UNAVAILABLE")
        self._editor = (int(fields[1]), fields[2].decode())

    def _listen(self):
        try:
            while True:
                fields = self._lines.readline(96).split()
                if fields == [b"PING"]:
                    continue
                with self._status:
                    if len(fields) == 3 and fields[0] == b"ACK":
                        if fields[2] not in (b"COMMIT_ACCEPTED", b"REJECTED", b"UNKNOWN",
                                b"NO_EDITOR", b"FOCUS_CHANGED", b"SENSITIVE_FIELD", b"COMPOSING_BUSY",
                                b"IME_NOT_ACTIVE", b"CANCELLED", b"DUPLICATE", b"AGENT_DISABLED"):
                            break
                        self._last = (int(fields[1]), fields[2].decode())
                    else:
                        self._state(fields)
                    self._status.notify_all()
                if fields[0] == b"STATE" and self._on_state:
                    self._on_state(*self._editor)
        except (OSError, ValueError, Unavailable):
            pass
        finally:
            with self._status:
                self._closed = True
                self._status.notify_all()
            if self._on_state:
                self._on_state(0, "DISCONNECTED")

    @property
    def editor(self):
        with self._status:
            return (0, "DISCONNECTED") if self._closed else self._editor

    def insert_text(self, text, request_id=None, *, editor=None, focused=lambda: True):
        """One finished string. An ambiguous result must never trigger a retry."""
        started = time.monotonic()
        if request_id is None:
            request_id = uuid.uuid4().hex
        if not isinstance(request_id, str) or not re.fullmatch(r"[a-zA-Z0-9_.-]{1,80}", request_id):
            return Result("", "REJECTED", 0)

        def done(code):
            return Result(request_id, code, round((time.monotonic() - started) * 1000, 2))

        if not valid_text(text):
            return done("REJECTED")
        if not self._lock.acquire(False):
            return done("BUSY")
        try:
            if request_id in self._seen:
                return done("DUPLICATE")
            if len(self._seen) >= 16384:
                return done("SESSION_LIMIT")
            generation, status = self.editor
            if editor is not None and editor != generation:
                return done("FOCUS_CHANGED")
            if status != READY:
                return done(status)
            self._sequence += 1
            seq = self._sequence
            data = f"{seq} {generation} ".encode() + base64.b64encode(text.encode()) + b"\n"
            if not focused() or self.editor != (generation, READY):
                return done("FOCUS_CHANGED")
            self._seen.add(request_id)
            try:
                self._stream.sendall(data)
                with self._status:
                    self._status.wait_for(lambda: self._closed or
                        (self._last and self._last[0] == seq), timeout=1.5)
                    if self._last and self._last[0] == seq:
                        return done(self._last[1])
            except OSError:
                pass
            self.close()
            return done("UNKNOWN")
        finally:
            self._lock.release()

    text = insert_text

    def close(self):
        with self._status:
            self._closed = True
            self._status.notify_all()
        if self._stream is not None:
            try:
                self._stream.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
            self._stream.close()
        if self._thread is not None:
            self._thread.join(timeout=1)
        if self._lines is not None:
            self._lines.close()

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.close()


def serve_mirror(source, output, adb=None):
    """Private stdio protocol for a single mirror process. Never echo payloads."""
    write_lock = threading.Lock()

    def emit(*parts):
        with write_lock:
            print(*parts, file=output, flush=True)

    def state(epoch, status):
        emit("STATE", epoch, status)

    def still_focused(key):
        # Check after decoding and immediately before the write, even if this
        # process was delayed or the window changed while the packet was queued.
        emit("CHECK", key, "FOCUS")
        if not select.select([source], [], [], 0.75)[0]:
            return False
        return source.readline(96).strip() == "ALLOW " + key

    serial = source.readline(256).strip()
    if not serial or len(serial) >= 255 or any(c.isspace() for c in serial):
        state(0, "AMBIGUOUS_TARGET")
        return
    try:
        with Agent(serial, adb=adb, on_state=state) as agent:
            while True:
                line = source.readline(33000)
                if not line or not line.endswith("\n"):
                    return
                fields = line.rstrip("\n").split(" ", 2)
                if len(fields) != 3 or not fields[0].isdigit() or not fields[1].isdigit():
                    return
                key, epoch, payload = fields
                text = base64.b64decode(payload, validate=True).decode()
                result = agent.insert_text(text, key, editor=int(epoch), focused=lambda: still_focused(key))
                emit("ACK", result.request_id, result.status)
    except Unavailable as error:
        state(0, str(error))
    except (OSError, ValueError):
        return


if __name__ == "__main__":
    import sys
    serve_mirror(sys.stdin, sys.stdout)
