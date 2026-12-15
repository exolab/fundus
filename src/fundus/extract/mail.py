"""E-mails (.eml): headers and body; attachments are added as their own documents (see archive)."""

import email
import email.policy
from pathlib import Path

from lxml import html as lxml_html

from . import Extraction, Section
from .markup import html_sections

HEADERS = (("Subject", "Betreff"), ("From", "Von"), ("To", "An"), ("Cc", "Cc"), ("Date", "Datum"))


def parse(data: bytes):
    return email.message_from_bytes(data, policy=email.policy.default)


def body_text(message) -> str:
    part = message.get_body(preferencelist=("plain", "html"))
    if part is None:
        return ""
    content = part.get_content()
    if part.get_content_type() == "text/html":
        return "\n".join(s.text for s in html_sections(lxml_html.document_fromstring(content or "<p></p>")))
    return content.strip()


def extract_email(path: Path) -> Extraction:
    message = parse(path.read_bytes())
    header_lines = [f"{label}: {message[name]}" for name, label in HEADERS if message[name]]
    text = "\n".join(header_lines) + "\n\n" + body_text(message)
    subject = str(message["Subject"] or "")
    return Extraction(kind="email", pages=None, sections=[Section(text=text.strip(), location=subject)])
