"""Load service configuration without logging credentials."""
from dataclasses import dataclass, field
import os
from pathlib import Path
from urllib.parse import parse_qs, urlsplit


@dataclass(frozen=True)
class Settings:
    database_url: str = field(repr=False)
    service_token: str = field(repr=False)

    @classmethod
    def load(cls):
        if os.getenv("MEHMAAN_CORE_ENABLED") != "true" or os.getenv("VERCEL_ENV") == "production":
            raise RuntimeError("CORE development service is disabled")
        credential = os.getenv("MEHMAAN_CORE_DATABASE_URL")
        if not credential:
            path = Path(".mehmaan/core-development/runtime.env")
            if path.is_file():
                for line in path.read_text(encoding="utf8").splitlines():
                    if line.startswith("MEHMAAN_CORE_DATABASE_URL="):
                        credential = line.split("=", 1)[1]
                        break
        token = os.getenv("MEHMAAN_CORE_SERVICE_TOKEN", "")
        if not credential or len(token) < 32:
            raise RuntimeError("CORE database credentials and a service token are required")
        url = urlsplit(credential)
        params = parse_qs(url.query)
        host = os.getenv("MEHMAAN_CORE_DEV_HOST", "")
        neon = (host.startswith("ep-") and host.endswith(".neon.tech") and url.port in (None, 5432)
                and url.hostname == host.replace(".", "-pooler.", 1)
                and url.path == "/neondb" and params == {"sslmode": ["verify-full"]})
        local = (host == url.hostname == "127.0.0.1"
                 and url.path.startswith(("/mehmaan_core_test_", "/mehmaan_core_phase1_")) and not params)
        if url.username != "mehmaan_core_runtime" or not url.password or not (neon or local):
            raise RuntimeError("The CORE runtime database must be the verified development endpoint")
        return cls(credential, token)
