"""Writes MARS's callers file (spec 065) from MARS_TOKEN, printing it to stdout. Run by the mars service
in docker-compose.yml at each start: only the token's SHA-256 is written, to a tmpfs, never the token.

One caller, "bridgebot": every workspace ("*"), every API in MARS's config, and it may send each
workspace's own set of APIs (MARS spec 002). Its knowledge classes are MARS_BRIDGEBOT_DATA_CLASSES
(default: the public classes, since bots answer in public channels).
"""
import hashlib
import json
import os
import sys

token = os.environ.get("MARS_TOKEN", "").strip()
if len(token) < 32:
    sys.exit("mars: MARS_TOKEN must be set (32+ characters) in the .env next to docker-compose.yml, "
             "with the same value in BridgeBot's backend/.env")
classes = [c.strip() for c in os.environ.get("MARS_BRIDGEBOT_DATA_CLASSES", "public_web,org_faq").split(",") if c.strip()]
json.dump([{"caller_id": "bridgebot", "key_sha256": hashlib.sha256(token.encode()).hexdigest(),
            "data_classes": classes, "workspaces": ["*"], "manage_workspace_apis": True}], sys.stdout)
