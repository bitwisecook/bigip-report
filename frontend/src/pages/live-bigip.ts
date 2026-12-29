// SPDX-License-Identifier: MIT

export interface LiveRestCodec {
  live_rest_kinds(): string;
  live_rest_version(response: string): string;
  live_rest_step(kind: string, replies: string): string;
}

export type LiveCredentials =
  | { token: string }
  | { username: string; password: string };

type Reply = { status: number; body: string };
type RestStep = { next: string } | { text: string } | { unavailable: true };
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const MAX_CAPTURE_BYTES = 64 * 1024 * 1024;
const MAX_REQUESTS = 256;

export function managementOrigin(value: string): string {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error("Enter a BIG-IP management URL starting with https://.");
  }
  const loopback = url.protocol === "http:" && url.hostname === "127.0.0.1";
  if (
    (!loopback && url.protocol !== "https:") || url.username || url.password || url.pathname !== "/" ||
    url.search || url.hash || url.origin === location.origin
  ) {
    throw new Error("Enter a BIG-IP HTTPS management address or the local report proxy address.");
  }
  return url.origin;
}

export function restrictConnections(source: string): void {
  const policy = document.createElement("meta");
  policy.httpEquiv = "Content-Security-Policy";
  policy.content = `connect-src ${source}`;
  document.head.append(policy);
}

function requestHeaders(credentials: LiveCredentials): Headers {
  const headers = new Headers({ Accept: "application/json" });
  if ("token" in credentials) {
    if (!credentials.token || /[^\x21-\x7e]/.test(credentials.token)) {
      throw new Error("Enter a valid BIG-IP iControl REST token.");
    }
    headers.set("X-F5-Auth-Token", credentials.token);
  } else {
    if (!credentials.username || credentials.username.includes(":") || !credentials.password) {
      throw new Error("Enter the username and password of a local BIG-IP account.");
    }
    const bytes = new TextEncoder().encode(`${credentials.username}:${credentials.password}`);
    let basic = "";
    for (const byte of bytes) basic += String.fromCharCode(byte);
    headers.set("Authorization", `Basic ${btoa(basic)}`);
  }
  return headers;
}

export async function collectLiveConfiguration(
  codec: LiveRestCodec,
  origin: string,
  credentials: LiveCredentials,
): Promise<{ source: File; missing: string[] }> {
  const headers = requestHeaders(credentials);
  let requested = 0;
  let received = 0;

  async function get(path: string): Promise<Reply> {
    const url = new URL(path, origin);
    if (!path.startsWith("/mgmt/tm/") || url.origin !== origin || !url.pathname.startsWith("/mgmt/tm/") || url.hash) {
      throw new Error("The driver requested a URL outside the selected BIG-IP management API.");
    }
    if (++requested > MAX_REQUESTS) throw new Error("This device exceeds the live request limit. Use an SCF or UCS file.");
    const signal = AbortSignal.timeout(20_000);
    let response: Response;
    try {
      const options: RequestInit & { targetAddressSpace?: "loopback" } = {
        method: "GET",
        headers,
        credentials: "omit",
        redirect: "error",
        referrerPolicy: "no-referrer",
        cache: "no-store",
        signal,
      };
      if (url.protocol === "http:" && url.hostname === "127.0.0.1") {
        options.targetAddressSpace = "loopback";
      }
      response = await fetch(url, options);
    } catch {
      throw new Error("Could not reach BIG-IP. Check the management address, TLS certificate, and browser cross-origin and local network permissions.");
    }
    if (response.status === 401 || response.status === 403) {
      throw new Error(`BIG-IP refused the read (HTTP ${response.status}). Check the credentials and read permissions.`);
    }
    const reader = response.body?.getReader();
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let body = "";
    let size = 0;
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        received += value.byteLength;
        if (size > MAX_RESPONSE_BYTES || received > MAX_CAPTURE_BYTES) {
          await reader.cancel();
          throw new Error("The live configuration exceeds the browser capture limit. Use an SCF or UCS file.");
        }
        body += decoder.decode(value, { stream: true });
      }
      body += decoder.decode();
    }
    return { status: response.status, body };
  }

  const version = await get("/mgmt/tm/sys/version");
  if (version.status !== 200) throw new Error(`BIG-IP version read failed (HTTP ${version.status}).`);
  const text = [`#TMSH-VERSION: ${codec.live_rest_version(version.body)}\n`];
  const missing: string[] = [];
  const kinds = JSON.parse(codec.live_rest_kinds()) as string[];
  for (const kind of kinds) {
    const replies: Record<string, Reply> = Object.create(null);
    for (;;) {
      const step = JSON.parse(codec.live_rest_step(kind, JSON.stringify(replies))) as RestStep;
      if ("text" in step) {
        text.push(step.text);
        break;
      }
      if ("unavailable" in step) {
        missing.push(kind);
        break;
      }
      if (step.next in replies) throw new Error("The driver requested the same page twice.");
      replies[step.next] = await get(step.next);
    }
  }
  if (missing.length === kinds.length) {
    throw new Error("BIG-IP did not provide any of the object types in the live report.");
  }
  const host = new URL(origin).host.replace(/[^a-zA-Z0-9._-]/g, "_");
  return { source: new File(text, `live-${host}.scf`, { type: "text/plain" }), missing };
}
