"""SMTP and development-console email delivery adapters."""

from __future__ import annotations

import html
import smtplib
from email.message import EmailMessage

from objectkloud.core.logging import get_logger

logger = get_logger(__name__)


class ConsoleEmailSender:
    """Logs verification codes to the server console for local development and testing."""

    def send_verification_email(
        self,
        *,
        to_email: str,
        username: str,
        code: str,
        expires_minutes: int,
    ) -> None:
        """Emit a clearly visible verification code log entry (never used in production)."""
        logger.warning(
            "[DEV EMAIL] Verification code for %s <%s>: %s (expires in %d min)",
            username,
            to_email,
            code,
            expires_minutes,
        )


class SMTPEmailSender:
    """Delivers transactional verification emails over SMTP with optional STARTTLS/auth."""

    def __init__(
        self,
        *,
        host: str,
        port: int = 587,
        username: str = "",
        password: str = "",
        from_email: str = "noreply@objectkloud.local",
        use_tls: bool = True,
        timeout_seconds: float = 10.0,
    ) -> None:
        self._host = host
        self._port = port
        self._username = username
        self._password = password
        self._from_email = from_email
        self._use_tls = use_tls
        self._timeout_seconds = timeout_seconds

    def send_verification_email(
        self,
        *,
        to_email: str,
        username: str,
        code: str,
        expires_minutes: int,
    ) -> None:
        """Send a plain-text and HTML 6-digit verification code email via SMTP."""
        msg = EmailMessage()
        msg["Subject"] = f"ObjectKloud verification code: {code}"
        msg["From"] = self._from_email
        msg["To"] = to_email
        msg.set_content(
            f"Hi {username},\n\n"
            f"Your ObjectKloud verification code is: {code}\n\n"
            f"This code expires in {expires_minutes} minutes.\n"
            "If you did not create an ObjectKloud account, you can ignore this email.\n"
        )
        msg.add_alternative(
            f"""\
<html>
  <body style="font-family: -apple-system, sans-serif; color: #18181b;">
    <div style="max-width: 460px; margin: 24px auto; padding: 24px;
                border: 1px solid #e4e4e7; border-radius: 12px;">
      <h2 style="margin: 0 0 8px;">Verify your ObjectKloud email</h2>
      <p style="margin: 0 0 20px; color: #52525b;">
        Hi {html.escape(username)}, enter this 6-digit code to activate your account:
      </p>
      <div style="font-size: 32px; font-weight: 700; letter-spacing: 0.25em;
                  padding: 14px 18px; background: #f4f4f5; border-radius: 8px;
                  text-align: center; font-family: ui-monospace, monospace;">
        {code}
      </div>
      <p style="margin: 20px 0 0; font-size: 13px; color: #71717a;">
        Expires in {expires_minutes} minutes. If you didn't request this, ignore this email.
      </p>
    </div>
  </body>
</html>
""",
            subtype="html",
        )

        with smtplib.SMTP(self._host, self._port, timeout=self._timeout_seconds) as smtp:
            if self._use_tls:
                smtp.starttls()
            if self._username:
                smtp.login(self._username, self._password)
            smtp.send_message(msg)
