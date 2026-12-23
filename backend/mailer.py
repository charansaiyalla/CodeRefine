"""Outgoing email. Falls back to the server log when SMTP is not configured."""

import smtplib
from email.message import EmailMessage

import config

# Last message sent, for tests and local development.
outbox = []


def send_email(to, subject, body):
    outbox.append({"to": to, "subject": subject, "body": body})
    del outbox[:-20]

    if not config.SMTP_HOST:
        if config.IS_PROD:
            config.log.error("SMTP not configured; could not email %s (%s)", to, subject)
            return False
        config.log.warning("SMTP not configured. Email to %s: %s\n%s", to, subject, body)
        return True

    msg = EmailMessage()
    msg["From"] = config.SMTP_FROM
    msg["To"] = to
    msg["Subject"] = subject
    msg.set_content(body)
    try:
        with smtplib.SMTP(config.SMTP_HOST, config.SMTP_PORT, timeout=10) as smtp:
            smtp.starttls()
            if config.SMTP_USER:
                smtp.login(config.SMTP_USER, config.SMTP_PASSWORD)
            smtp.send_message(msg)
        return True
    except Exception:
        config.log.exception("Failed to send email to %s", to)
        return False


def send_password_reset(to, token):
    link = f"{config.FRONTEND_URL}/reset-password?token={token}"
    body = (
        "Someone asked to reset the password for your CodeRefine account.\n\n"
        f"Reset it here (valid for {config.RESET_TOKEN_MINUTES} minutes):\n{link}\n\n"
        "If this wasn't you, ignore this email."
    )
    return send_email(to, "Reset your CodeRefine password", body)
