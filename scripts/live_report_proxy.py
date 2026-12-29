#!/usr/bin/env python3
"""Forward the report generator's read-only iControl REST calls from loopback."""
# SPDX-License-Identifier: MIT

import argparse
import http.client
from http.server import BaseHTTPRequestHandler, HTTPServer
import re
import ssl
from urllib.parse import parse_qsl, urlsplit

PAGE_ORIGIN = "https://bitwisecook.github.io"
LOOPBACK = "127.0.0.1"
LIMIT = 8 * 1024 * 1024
VERSION = "/mgmt/tm/sys/version"
COLLECTIONS = frozenset(
    f"/mgmt/tm/{kind}"
    for kind in (
        "ltm/virtual",
        "ltm/pool",
        "ltm/node",
        "ltm/rule",
        "ltm/profile/client-ssl",
        "ltm/profile/server-ssl",
        "sys/file/ssl-cert",
    )
)
AUTH = {"authorization": "Authorization", "x-f5-auth-token": "X-F5-Auth-Token"}


def https_origin(value):
    try:
        parts = urlsplit(value)
        valid = (
            parts.scheme == "https"
            and re.fullmatch(r"[a-zA-Z0-9.\[\]:_-]+", parts.netloc)
            and parts.hostname
            and parts.path in ("", "/")
            and not (parts.query or parts.fragment)
            and (parts.port is None or parts.port > 0)
        )
    except ValueError:
        valid = False
    if not valid:
        raise argparse.ArgumentTypeError("Enter an HTTPS origin with an optional port.")
    return parts


def report_path(target):
    try:
        path, separator, query = target.partition("?")
        if path == VERSION:
            return not separator
        if path not in COLLECTIONS:
            return False
        fields = parse_qsl(query, strict_parsing=True, max_num_fields=3)
    except ValueError:
        return False
    options = dict(fields)
    return (
        len(fields) == len(options) == 3
        and options.get("expandSubcollections") == "true"
        and options.get("$top") == "500"
        and re.fullmatch(r"[0-9]{1,9}", options.get("$skip", "")) is not None
    )


class Proxy(BaseHTTPRequestHandler):
    def setup(self):
        self.request.settimeout(12)
        super().setup()

    def log_message(self, *_):
        # The command does not log requests, credentials or response bodies.
        pass

    def reply(self, status, body=b"", *, cors=False):
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Vary", "Origin")
        if cors:
            self.send_header("Access-Control-Allow-Origin", self.server.origin)
            if self.command == "OPTIONS":
                self.send_header("Access-Control-Allow-Methods", "GET")
                self.send_header("Access-Control-Allow-Headers", ", ".join(AUTH.values()))
                if self.headers.get("Access-Control-Request-Private-Network") == "true":
                    self.send_header("Access-Control-Allow-Private-Network", "true")
        self.end_headers()
        if body:
            self.wfile.write(body)

    def scoped(self):
        return (
            self.headers.get_all("Host") == [f"{LOOPBACK}:{self.server.server_port}"]
            and self.headers.get_all("Origin") == [self.server.origin]
            and self.headers.get_all("Content-Length") in (None, ["0"])
            and self.headers.get_all("Transfer-Encoding") is None
            and len(self.path) <= 1024
            and report_path(self.path)
        )

    def do_OPTIONS(self):
        requested = self.headers.get_all("Access-Control-Request-Headers", [])
        names = {name.strip().lower() for name in requested[0].split(",")} if len(requested) == 1 else set()
        if (
            not self.scoped()
            or self.headers.get_all("Access-Control-Request-Method") != ["GET"]
            or len(names) != 1
            or not names <= AUTH.keys()
        ):
            self.reply(403)
            return
        self.reply(204, cors=True)

    def do_GET(self):
        if not self.scoped():
            self.reply(403)
            return
        credentials = [
            (header, value)
            for header in AUTH.values()
            for value in self.headers.get_all(header, [])
        ]
        if len(credentials) != 1:
            self.reply(401, cors=True)
            return
        header, secret = credentials[0]
        pattern = r"Basic [A-Za-z0-9+/]+={0,2}" if header == "Authorization" else r"[!-~]+"
        if len(secret) > 4096 or re.fullmatch(pattern, secret) is None:
            self.reply(401, cors=True)
            return
        upstream = self.server.upstream
        connection = http.client.HTTPSConnection(
            upstream.hostname, upstream.port, timeout=10, context=self.server.tls
        )
        try:
            connection.request("GET", self.path, headers={
                header: secret, "Accept": "application/json", "Accept-Encoding": "identity",
            })
            result = connection.getresponse()
            status = result.status
            if 300 <= status < 400:
                status, body = 502, b'{"message":"The BIG-IP redirected the request."}'
            elif result.headers.get_content_type() != "application/json":
                status = status if status >= 400 else 502
                body = b'{"message":"The BIG-IP did not return JSON."}'
            else:
                body = result.read(LIMIT + 1)
                if len(body) > LIMIT:
                    status, body = 502, b'{"message":"The BIG-IP response exceeded the size limit."}'
        except (OSError, http.client.HTTPException):
            status, body = 502, b'{"message":"Could not reach the BIG-IP over trusted HTTPS."}'
        finally:
            connection.close()
        self.reply(status, body, cors=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--upstream", required=True, type=https_origin, help="BIG-IP management HTTPS origin")
    parser.add_argument("--ca", help="PEM file containing the CA trusted for the upstream BIG-IP")
    parser.add_argument("--origin", default=PAGE_ORIGIN, type=https_origin, help="HTTPS origin serving the report generator")
    parser.add_argument("--port", type=int, default=8765, help="loopback port (default 8765)")
    args = parser.parse_args()
    if not 0 <= args.port <= 65535:
        parser.error("--port must be between 0 and 65535")
    with HTTPServer((LOOPBACK, args.port), Proxy) as server:
        server.origin = f"{args.origin.scheme}://{args.origin.netloc}"
        server.upstream = args.upstream
        server.tls = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        if args.ca:
            server.tls.load_verify_locations(cafile=args.ca)
        else:
            server.tls.load_default_certs()
        print(f"Enter http://{LOOPBACK}:{server.server_port} in Use a live BIG-IP. Press Ctrl-C to stop.", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
