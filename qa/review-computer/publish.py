"""Publish the isolated review computer's current encrypted invitation."""
import base64
import io
import json
import logging
import os
import time
import urllib.error
import urllib.request
from pathlib import Path

import qrcode
from cryptography.hazmat.primitives.ciphers.aead import AESGCM


def encode(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def bridge(path, payload=None):
    data = None if payload is None else json.dumps(payload).encode()
    request = urllib.request.Request("http://127.0.0.1:4318/api/admin/" + path, data=data,
                                     headers={"Authorization": "Bearer " + admin,
                                              "Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=5) as response:
        return json.load(response)


def invitation():
    details = bridge("invite", {"ttl": "3h"})
    uri = "typebridge://pair?data=" + encode(json.dumps(details, separators=(",", ":")).encode())
    qr = qrcode.QRCode(error_correction=qrcode.constants.ERROR_CORRECT_L, box_size=6, border=4)
    qr.add_data(uri)
    png = io.BytesIO()
    qr.make_image().save(png, format="PNG")
    return {"png": encode(png.getvalue()), "expiresAt": details["expiresAt"]}


def receipt_time():
    try:
        receipt = json.loads(Path(os.environ["REVIEW_RECEIPT"]).read_text())
        return int(receipt["receivedAt"]) if receipt["matched"] is True else 0
    except (OSError, KeyError, ValueError):
        return 0


def publish(body):
    iv = os.urandom(12)
    sealed = cipher.encrypt(iv, json.dumps(body, separators=(",", ":")).encode(), None)
    data = (encode(iv) + "." + encode(sealed)).encode("ascii")
    request = urllib.request.Request(endpoint, data=data, method="PUT",
                                     headers={"Authorization": "Bearer " + writer,
                                              "User-Agent": "TypeBridge-Review-Publisher/1.0",
                                              "Content-Type": "text/plain"})
    with urllib.request.urlopen(request, timeout=10) as response:
        if response.status != 204:
            raise ValueError("Update was not acknowledged")


if __name__ == "__main__":
    from urllib.parse import urlsplit
    endpoint = os.environ["REVIEW_URL"].rstrip("/") + "/state"
    url = urlsplit(endpoint)
    if url.scheme != "https" or url.username or url.password or url.query or url.fragment:
        raise ValueError("A dedicated HTTPS review origin is required")
    admin = Path(os.environ["REVIEW_ADMIN_FILE"]).read_text().strip()
    cipher = AESGCM(base64.urlsafe_b64decode(os.environ["REVIEW_ACCESS_CODE"] + "="))
    writer = os.environ["REVIEW_WRITE_CODE"]
    last_devices = None
    body = None
    while True:
        try:
            state = bridge("devices")
            if not state["remote"]["connected"]:
                raise ValueError("Receiver offline")
            devices = {(item["id"], item.get("expiresAt")) for item in state["devices"]}
            if not body or devices != last_devices or body["expiresAt"] < time.time() * 1000 + 30000:
                body = invitation()
                last_devices = devices
            publish({**body, "receivedAt": receipt_time()})
        except urllib.error.HTTPError as err:
            logging.warning("Review heartbeat HTTP status %d", err.code)
        except Exception as err:
            logging.warning("Review heartbeat failed (%s)", type(err).__name__)
        time.sleep(12)
