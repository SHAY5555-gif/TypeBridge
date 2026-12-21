"""Fixture for TBMirrorInputTest.m. Only the expected payload gets an acknowledgement."""
import base64
import sys

samples = {"mirror0": "测试10", "mirror1": "烤鸡胸肉饭", "mirror2": "שלום 北京 10 Hello 🙂"}
samples.update(late="测试10", lost="测试10")
device = sys.stdin.readline().strip()
if device not in samples:
    sys.exit(1)
print("STATE 7 READY", flush=True)
seq, epoch, payload = sys.stdin.readline().strip().split(" ")
if epoch != "7" or base64.b64decode(payload).decode() != samples[device]:
    sys.exit(2)
print("CHECK", seq, "FOCUS", flush=True)
expected = "CANCEL " if device == "late" else "ALLOW "
if sys.stdin.readline().strip() != expected + seq:
    sys.exit(4)
if device == "lost":
    sys.exit(0)
print("ACK", seq, "FOCUS_CHANGED" if device == "late" else "COMMIT_ACCEPTED", flush=True)
if sys.stdin.readline():
    sys.exit(3)
