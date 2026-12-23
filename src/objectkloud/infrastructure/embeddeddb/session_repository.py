"""EmbeddedDB-backed user login session repository for multi-device revocation."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from objectkloud.core.exceptions import NotFoundError, ObjectKloudError
from objectkloud.domain.users import UserSession
from objectkloud.infrastructure.embeddeddb.codec import decode_json, encode_json
from objectkloud.infrastructure.embeddeddb.index import EmbeddedDBIdentifierIndex
from objectkloud.infrastructure.embeddeddb.manager import EmbeddedDBManager

SESSIONS_TREE = "sessions"
USER_SESSIONS_TREE = "_user_sessions"
SESSION_NAMESPACE = "sessions"


def _serialize_session(session: UserSession) -> bytes:
    return encode_json(
        {
            "id": session.id,
            "session_id": session.session_id,
            "user_id": session.user_id,
            "device_label": session.device_label,
            "ip_address": session.ip_address,
            "created_at": session.created_at.isoformat(),
            "last_seen_at": session.last_seen_at.isoformat(),
            "revoked_at": session.revoked_at.isoformat() if session.revoked_at else None,
        }
    )


def _deserialize_session(raw: bytes) -> UserSession:
    data: dict[str, Any] = decode_json(raw)
    revoked_raw = data.get("revoked_at")
    return UserSession(
        id=int(data["id"]),
        session_id=str(data["session_id"]),
        user_id=int(data["user_id"]),
        device_label=str(data.get("device_label", "Unknown device")),
        ip_address=str(data.get("ip_address", "unknown")),
        created_at=datetime.fromisoformat(str(data["created_at"])),
        last_seen_at=datetime.fromisoformat(str(data["last_seen_at"])),
        revoked_at=datetime.fromisoformat(str(revoked_raw)) if revoked_raw else None,
    )


class EmbeddedDBSessionRepository:
    """Stores login sessions in 'sessions' tree indexed by '_user_sessions'."""

    def __init__(
        self,
        db_manager: EmbeddedDBManager,
        index: EmbeddedDBIdentifierIndex | None = None,
        tree_name: str = SESSIONS_TREE,
        user_tree_name: str = USER_SESSIONS_TREE,
    ) -> None:
        self._db_manager = db_manager
        self._index = index or EmbeddedDBIdentifierIndex(db_manager)
        self._tree_name = tree_name
        self._user_tree_name = user_tree_name

    def _read_user_session_ids(self, user_id: int) -> list[int]:
        if not self._db_manager.has_tree(self._user_tree_name):
            return []
        raw = self._db_manager.db.open_tree(self._user_tree_name).get(user_id)
        if raw is None:
            return []
        decoded = decode_json(raw)
        if not isinstance(decoded, list):
            raise ObjectKloudError("Corrupt user session index.", code="storage_corrupt")
        return [int(sid) for sid in decoded]

    def _write_user_session_ids(self, user_id: int, ids: list[int]) -> None:
        if not ids:
            if self._db_manager.has_tree(self._user_tree_name):
                self._db_manager.db.open_tree(self._user_tree_name).delete(user_id)
            return
        tree = self._db_manager.get_or_create_tree(self._user_tree_name)
        tree.put(user_id, encode_json(ids))

    def get_by_session_id(self, session_id: str) -> UserSession | None:
        """Load a session by external session_id."""
        internal_id = self._index.get_id(SESSION_NAMESPACE, session_id)
        if internal_id is None or not self._db_manager.has_tree(self._tree_name):
            return None
        raw = self._db_manager.db.open_tree(self._tree_name).get(internal_id)
        return _deserialize_session(raw) if raw is not None else None

    def create_session(
        self,
        *,
        session_id: str,
        user_id: int,
        device_label: str,
        ip_address: str,
        timestamp: datetime,
    ) -> UserSession:
        """Atomically persist a new active login session."""
        with self._db_manager.transaction():
            internal_id, _ = self._index.get_or_create_id(SESSION_NAMESPACE, session_id)
            session = UserSession(
                id=internal_id,
                session_id=session_id,
                user_id=user_id,
                device_label=device_label[:120] or "Unknown device",
                ip_address=ip_address[:64] or "unknown",
                created_at=timestamp,
                last_seen_at=timestamp,
                revoked_at=None,
            )
            tree = self._db_manager.get_or_create_tree(self._tree_name)
            tree.put(session.id, _serialize_session(session))
            ids = self._read_user_session_ids(user_id)
            if session.id not in ids:
                ids.append(session.id)
                self._write_user_session_ids(user_id, ids)
            return session

    def list_by_user(self, user_id: int) -> list[UserSession]:
        """Return all active (non-revoked) sessions for user_id sorted newest first."""
        if not self._db_manager.has_tree(self._tree_name):
            return []
        tree = self._db_manager.db.open_tree(self._tree_name)
        sessions: list[UserSession] = []
        for internal_id in self._read_user_session_ids(user_id):
            raw = tree.get(internal_id)
            if raw is None:
                continue
            sess = _deserialize_session(raw)
            if sess.is_active:
                sessions.append(sess)
        return sorted(sessions, key=lambda s: s.last_seen_at, reverse=True)

    def revoke_session(self, *, session_id: str, user_id: int, revoked_at: datetime) -> UserSession:
        """Mark a single session revoked if owned by user_id."""
        with self._db_manager.transaction():
            sess = self.get_by_session_id(session_id)
            if sess is None or sess.user_id != user_id:
                raise NotFoundError("Login session was not found.")
            updated = UserSession(
                id=sess.id,
                session_id=sess.session_id,
                user_id=sess.user_id,
                device_label=sess.device_label,
                ip_address=sess.ip_address,
                created_at=sess.created_at,
                last_seen_at=sess.last_seen_at,
                revoked_at=revoked_at,
            )
            tree = self._db_manager.get_or_create_tree(self._tree_name)
            tree.put(updated.id, _serialize_session(updated))
            return updated

    def revoke_all_for_user(self, *, user_id: int, revoked_at: datetime) -> int:
        """Revoke all active sessions belonging to user_id."""
        with self._db_manager.transaction():
            if not self._db_manager.has_tree(self._tree_name):
                return 0
            tree = self._db_manager.db.open_tree(self._tree_name)
            count = 0
            for internal_id in self._read_user_session_ids(user_id):
                raw = tree.get(internal_id)
                if raw is None:
                    continue
                sess = _deserialize_session(raw)
                if not sess.is_active:
                    continue
                revoked = UserSession(
                    id=sess.id,
                    session_id=sess.session_id,
                    user_id=sess.user_id,
                    device_label=sess.device_label,
                    ip_address=sess.ip_address,
                    created_at=sess.created_at,
                    last_seen_at=sess.last_seen_at,
                    revoked_at=revoked_at,
                )
                tree.put(revoked.id, _serialize_session(revoked))
                count += 1
            return count

    def touch_session(self, *, session_id: str, timestamp: datetime) -> None:
        """Update last_seen_at on an active session."""
        with self._db_manager.transaction():
            sess = self.get_by_session_id(session_id)
            if sess is None or not sess.is_active:
                return
            updated = UserSession(
                id=sess.id,
                session_id=sess.session_id,
                user_id=sess.user_id,
                device_label=sess.device_label,
                ip_address=sess.ip_address,
                created_at=sess.created_at,
                last_seen_at=timestamp,
                revoked_at=None,
            )
            self._db_manager.get_or_create_tree(self._tree_name).put(
                updated.id,
                _serialize_session(updated),
            )

    def delete_all_for_user(self, user_id: int) -> int:
        """Permanently delete all session records and indexes belonging to user_id."""
        with self._db_manager.transaction():
            ids = self._read_user_session_ids(user_id)
            if not ids:
                return 0
            deleted = 0
            if self._db_manager.has_tree(self._tree_name):
                tree = self._db_manager.db.open_tree(self._tree_name)
                for internal_id in ids:
                    raw = tree.get(internal_id)
                    if raw is not None:
                        sess = _deserialize_session(raw)
                        self._index.delete(SESSION_NAMESPACE, sess.session_id)
                        tree.delete(internal_id)
                        deleted += 1
            self._write_user_session_ids(user_id, [])
            return deleted
