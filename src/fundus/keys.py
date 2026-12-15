"""API keys live in the OS credential store (macOS Keychain, Windows Credential Manager)."""

import logging
import threading

log = logging.getLogger(__name__)

SERVICE = "Fundus"


class KeyringSecrets:
    def __init__(self):
        self._cache: dict[str, str | None] = {}
        self._lock = threading.Lock()

    def get(self, provider: str) -> str | None:
        with self._lock:
            if provider not in self._cache:
                import keyring

                try:
                    self._cache[provider] = keyring.get_password(SERVICE, provider)
                except Exception:
                    log.exception("could not read key for %s from the credential store", provider)
                    return None
            return self._cache[provider]

    def set(self, provider: str, key: str):
        import keyring

        with self._lock:
            keyring.set_password(SERVICE, provider, key)
            self._cache[provider] = key

    def delete(self, provider: str):
        import keyring
        from keyring.errors import PasswordDeleteError

        with self._lock:
            try:
                keyring.delete_password(SERVICE, provider)
            except PasswordDeleteError:
                pass
            self._cache[provider] = None


class MemorySecrets:
    def __init__(self):
        self._keys: dict[str, str] = {}

    def get(self, provider: str) -> str | None:
        return self._keys.get(provider)

    def set(self, provider: str, key: str):
        self._keys[provider] = key

    def delete(self, provider: str):
        self._keys.pop(provider, None)
