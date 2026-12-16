"""Apply only the committed Supabase Auth email subjects and bodies."""

import argparse
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import re
import sys
import tomllib
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

DATABASE = Path(__file__).resolve().parents[1] / "packages/database"
TEMPLATES = (
    "confirmation", "magic_link", "recovery", "invite", "email_change", "reauthentication",
)
NOTIFICATIONS = (
    "password_changed", "email_changed", "phone_number_changed", "identity_linked",
    "identity_unlinked", "mfa_factor_enrolled", "mfa_factor_unenrolled",
)


def body_key(name):
    return f"mailer_templates_{name}_content"


def read_payload(database=DATABASE):
    auth_email = tomllib.loads((database / "supabase/config.toml").read_text())["auth"]["email"]
    directory = (database / "supabase/templates").resolve()
    payload = {}
    for kind, names in (("template", TEMPLATES), ("notification", NOTIFICATIONS)):
        for name in names:
            section = auth_email[kind][name]
            key = name if kind == "template" else f"{name}_notification"
            path = (database / section["content_path"]).resolve()
            if path != directory / f"{key}.html":
                raise ValueError(f"Unexpected template path for {key}")
            subject, body = section["subject"], path.read_text(encoding="utf-8")
            if not isinstance(subject, str) or not subject.strip() or not body.strip():
                raise ValueError(f"Empty subject or body for {key}")
            # The CLI/GoTrue use phone_number_changed, but Management API uses phone_changed.
            api_key = "phone_changed_notification" if key == "phone_number_changed_notification" else key
            payload[f"mailer_subjects_{api_key}"] = subject
            payload[body_key(api_key)] = body
    return payload


class AuthActions(HTMLParser):
    def __init__(self):
        super().__init__()
        self.links = set()

    def handle_starttag(self, tag, attrs):
        if tag != "a":
            return
        for key, value in attrs:
            if key != "href" or not value:
                continue
            # HTMLParser decodes &amp;. Normalize whitespace inside Go variables.
            value = re.sub(r"{{\s*(\.[A-Za-z]+)\s*}}", r"{{\1}}", value.strip())
            if re.search(r"{{\.(?:ConfirmationURL|TokenHash|Token|RedirectTo)}}", value):
                self.links.add(value)


def actions(body, site_url):
    parser = AuthActions()
    parser.feed(body)
    base = site_url.rstrip("/")
    links = {
        "{{.SiteURL}}" + link[len(base):] if base and link.startswith(base + "/") else link
        for link in parser.links
    }
    # An OTP printed in the body is not interchangeable with a token in a link.
    without_tags = re.sub(r"<[^>]*>", "", body)
    return links, bool(re.search(r"{{\s*\.Token\s*}}", without_tags))


def verify_existing_flows(current, desired):
    site = current.get("site_url") or ""
    if not isinstance(site, str):
        raise ValueError("Invalid Supabase Site URL")
    for name in TEMPLATES:
        key = body_key(name)
        if key not in current:
            raise ValueError(f"Supabase did not return the existing {name} template")
        # Supabase loads its built-in template when custom content is not configured.
        default = "{{ .Token }}" if name == "reauthentication" else '<a href="{{ .ConfirmationURL }}">Continue</a>'
        live = actions(current[key] or default, site)
        proposed = actions(desired[key], site)
        if live != proposed:
            raise ValueError(f"The production {name} action differs; no e-mail settings were written")


def sync(request, desired, apply):
    current = request("GET")
    verify_existing_flows(current, desired)
    changes = {key: value for key, value in desired.items() if current.get(key) != value}
    if not changes:
        print("All 13 Auth templates already match.")
        return
    if not apply:
        print(f"Verified the current Auth actions. {len(changes)} subject/body fields would change.")
        return
    request("PATCH", changes)
    updated = request("GET")
    mismatches = sorted(key for key, value in desired.items() if updated.get(key) != value)
    if mismatches:
        raise ValueError("Supabase read-back differs for: " + ", ".join(mismatches))
    print(f"Applied and verified {len(changes)} Auth email fields.")


def management_api(project, access_token):
    url = f"https://api.supabase.com/v1/projects/{project}/config/auth"

    def request(method, payload=None):
        data = None if payload is None else json.dumps(payload).encode()
        headers = {"Authorization": f"Bearer {access_token}", "Content-Type": "application/json"}
        with urlopen(Request(url, data=data, headers=headers, method=method), timeout=30) as response:
            return json.load(response) if method == "GET" else None

    return request


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project-ref")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--validate", action="store_true", help="Validate the committed files offline")
    mode.add_argument("--check", action="store_true", help="Compare against Supabase without writing")
    mode.add_argument("--apply", action="store_true", help="Apply to Supabase and verify")
    args = parser.parse_args()
    desired = read_payload()
    if args.validate:
        print(f"Validated {len(desired) // 2} committed Auth templates.")
        return
    if not re.fullmatch(r"[a-z0-9]{20}", args.project_ref or ""):
        raise ValueError("A valid Supabase project ref is required")
    token = os.environ.get("SUPABASE_ACCESS_TOKEN")
    if not token:
        raise ValueError("SUPABASE_ACCESS_TOKEN is missing")
    sync(management_api(args.project_ref, token), desired, apply=args.apply)


if __name__ == "__main__":
    try:
        main()
    except HTTPError as error:
        # Never log the live Auth configuration or the API response body.
        sys.exit(f"Supabase Management API returned HTTP {error.code}")
    except (ValueError, KeyError, URLError, OSError) as error:
        sys.exit(f"Could not sync Auth templates: {error}")
