"""Email delivery adapters for ObjectKloud transactional emails."""

from objectkloud.infrastructure.email.sender import ConsoleEmailSender, SMTPEmailSender

__all__ = ["ConsoleEmailSender", "SMTPEmailSender"]
