"""Run with python3 -B -m unittest from this directory. No Android device needed."""
import base64
import io
import json
import socket
import subprocess
import threading
import unittest
import uuid
from unittest.mock import patch

from typebridge import insert_text
from typebridge_agent import Agent, PREVIEW, Unavailable, select_usb, serve_mirror


class Fixture:
    def __init__(self, *, active=True, lost=False, bad_phone=False):
        self.active = active
        self.lost = lost
        self.bad_phone = bad_phone
        self.calls = []
        self.host_proved = False

    def usb(self, serial):
        if serial != "mirror":
            raise Unavailable("AMBIGUOUS_TARGET")
        return "71"

    def get(self, transport, command):
        if command == "am get-current-user":
            return "10"
        if self.active:
            return PREVIEW + "/app.typebridge.BridgeKeyboard"
        return "other/.Other"

    def pipe(self, transport, command, prefix="exec:"):
        assert transport == "71"
        client, phone = socket.socketpair()
        client.settimeout(2)
        if prefix == "exec:":
            assert command == "content read --user 10 --uri content://" + PREVIEW + ".ime.agent/session"
            with phone:
                phone.sendall(b"TB1 tb-" + b"a"*36 + b" " + b"b"*36 + b" " + b"c"*36 + b"\n")
        else:
            assert prefix == "localabstract:" and command == "tb-" + "a"*36
            threading.Thread(target=self._device, args=(phone,), daemon=True).start()
        return client

    def _device(self, phone):
        with phone, phone.makefile("rb") as lines:
            if self.bad_phone:
                phone.sendall(b"unrecognized\n")
                return
            phone.sendall(b"b"*36 + b"\n")
            self.host_proved = lines.readline() == b"c"*36 + b"\n"
            if not self.host_proved:
                return
            phone.sendall(b"STATE 18 READY\n")
            for line in lines:
                sequence, editor, data = line.strip().split()
                self.calls.append((editor, base64.b64decode(data).decode()))
                if self.lost:
                    return
                phone.sendall(b"ACK " + sequence + b" COMMIT_ACCEPTED\n")


class AgentTest(unittest.TestCase):
    def test_controller_supplies_only_a_string_over_stdin(self):
        key = str(uuid.uuid4())
        value = "  测试10 שָׁלוֹם 👩🏽‍💻  "
        with patch("typebridge.subprocess.run") as call:
            call.return_value = subprocess.CompletedProcess([], 0, json.dumps(
                {"requestId": key, "status": "COMMIT_ACCEPTED"}).encode())
            result = insert_text(value)
            self.assertEqual(key, result.request_id)
            self.assertEqual("COMMIT_ACCEPTED", result.status)
            self.assertEqual(value.encode(), call.call_args.kwargs["input"])
            self.assertEqual(1, len(call.call_args.args[0]))
            self.assertNotIn(value, call.call_args.args[0][0])
            self.assertEqual("REJECTED", insert_text("10\n").status)
            self.assertEqual("REJECTED", insert_text("🙂" * 4097).status)
            call.assert_called_once()

    def test_controller_never_retries_an_ambiguous_dispatch(self):
        with patch("typebridge.subprocess.run", side_effect=subprocess.TimeoutExpired("helper", 5)) as call:
            self.assertEqual("UNKNOWN", insert_text("测试10").status)
            call.assert_called_once()

    def test_only_one_resolved_usb_transport(self):
        rows = ["a device usb:1 transport_id:4", "a:5555 device transport_id:6",
                "b device usb:2 transport_id:5", "c unauthorized usb:3 transport_id:9"]
        self.assertEqual("4", select_usb(rows, "a"))
        self.assertEqual("5", select_usb(rows, "b"))
        self.assertEqual("4", select_usb(rows[:2]))
        for target in [None, "c", "a:5555", "missing"]:
            with self.assertRaises(Unavailable):
                select_usb(rows, target)
        with self.assertRaises(Unavailable):
            select_usb(rows + ["a device usb:7 transport_id:8"], "a")

    def test_single_commit_no_partial_digits_or_replay(self):
        adb = Fixture()
        with Agent("mirror", adb=adb) as agent:
            value = "测试10 שלום 👩🏽‍💻 é"
            self.assertEqual("COMMIT_ACCEPTED", agent.text(value, "once").status)
            self.assertEqual("DUPLICATE", agent.text(value, "once").status)
            for bad in ["", "10\n", "enter\r", "\t", "\ud800", "🙂"*4097]:
                self.assertEqual("REJECTED", agent.text(bad).status)
            self.assertEqual("FOCUS_CHANGED", agent.text(value, editor=17).status)
            self.assertEqual("FOCUS_CHANGED", agent.text(value, focused=lambda: False).status)
            self.assertEqual([(b"18", value)], adb.calls)

    def test_inactive_or_unrecognized_device_receives_nothing(self):
        for fixture in [Fixture(active=False), Fixture(bad_phone=True)]:
            with self.assertRaises(Unavailable):
                Agent("mirror", adb=fixture)
            self.assertFalse(fixture.host_proved)
            self.assertEqual([], fixture.calls)

    def test_lost_reply_is_unknown_and_never_retried(self):
        adb = Fixture(lost=True)
        with Agent("mirror", adb=adb) as agent:
            self.assertEqual("UNKNOWN", agent.text("测试10", "attempt").status)
            self.assertEqual("DUPLICATE", agent.text("测试10", "attempt").status)
            self.assertEqual("DISCONNECTED", agent.text("10").status)
        self.assertEqual([(b"18", "测试10")], adb.calls)

    def test_mirror_rechecks_focus_without_echoing_text(self):
        for answer in ("CANCEL 1", "ALLOW 2", "ALLOW 1"):
            adb = Fixture()
            encoded = base64.b64encode("测试10".encode()).decode()
            source = io.StringIO(f"mirror\n1 18 {encoded}\n{answer}\n")
            out = io.StringIO()
            with patch("typebridge_agent.select.select", return_value=([source], [], [])):
                serve_mirror(source, out, adb=adb)
            self.assertNotIn(encoded, out.getvalue())
            self.assertNotIn("测试10", out.getvalue())
            self.assertIn("CHECK 1 FOCUS", out.getvalue())
            if answer == "ALLOW 1":
                self.assertEqual([(b"18", "测试10")], adb.calls)
                self.assertIn("ACK 1 COMMIT_ACCEPTED", out.getvalue())
            else:
                self.assertEqual([], adb.calls)
                self.assertIn("ACK 1 FOCUS_CHANGED", out.getvalue())
