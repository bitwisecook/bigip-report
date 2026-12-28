// BIG-IP report-generator browser contract for the GitHub Pages deployment.
// SPDX-License-Identifier: MIT

import { createServer } from "node:http";
import { createServer as createTlsServer } from "node:https";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import {
  basename,
  dirname,
  extname,
  join,
  normalize,
  resolve,
} from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const site = resolve(
  process.argv[2] ?? join(here, "..", "..", "..", "site"),
);
const fixture = resolve(
  process.argv[3] ??
    join(here, "..", "..", "..", "fixtures", "report", "device-01.bigip.conf"),
);
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".wasm": "application/wasm",
};

function serve(tls) {
  const handle = (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    const relative = normalize(decodeURIComponent(url.pathname)).replace(
      /^(?:\.\.[/\\])+/,
      "",
    );
    const path = join(
      site,
      relative === "/" ? "index.html" : relative.replace(/\/$/, "/index.html"),
    );
    if (!path.startsWith(site)) return response.writeHead(403).end("no");
    readFile(path).then(
      (body) => {
        response.writeHead(200, {
          "content-type": types[extname(path)] ?? "application/octet-stream",
        });
        response.end(body);
      },
      () => response.writeHead(404).end("not found"),
    );
  };
  return listen(tls ? createTlsServer(tls, handle) : createServer(handle));
}

function listen(server) {
  return new Promise((resolveServer) =>
    server.listen(0, "127.0.0.1", () => resolveServer(server)),
  );
}

const { chromium } = createRequire(
  join(here, "..", "..", "..", "frontend", "package.json"),
)("playwright");

const server = await serve();
const { port } = server.address();
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
});
const context = await browser.newContext({ acceptDownloads: true });
const page = await context.newPage();
const problems = [];
page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
page.on("console", (message) => {
  if (message.type() === "error")
    problems.push(`console error: ${message.text()}`);
});
page.on("requestfailed", (request) =>
  problems.push(
    `request failed: ${request.url()} (${request.failure()?.errorText ?? "?"})`,
  ),
);

try {
  await page.goto(
    `http://127.0.0.1:${port}/bigip-report-generator/?pages-test=1`,
    {
      waitUntil: "load",
    },
  );
  await page.waitForFunction(
    () => document.querySelector("#status")?.classList.contains("ok"),
    undefined,
    { timeout: 120_000 },
  );
  const version = (await page.textContent("#ver"))?.trim();
  if (!version || !/^v\d+\.\d+\.\d+(?:[+-][\w.+-]+)?$/.test(version))
    throw new Error("the report WASM engine did not expose its version");
  const credit = page.locator("footer").filter({ hasText: "BIG-IP query engine" });
  await credit.getByRole("link", { name: "f5q" }).waitFor();
  assert.match(await credit.innerText(), /· Rendered \d{4}-[A-Z][a-z]{2}-\d{2} \d{2}:\d{2}:\d{2} UTC/);

  const source =
    "#TMSH-VERSION: 21.1.0.1\n" + (await readFile(fixture, "utf8")).trimEnd();
  const virtualServer = /^ltm virtual (\/\S+) \{/m.exec(source)?.[1];
  assert.ok(virtualServer, `no virtual server in ${fixture}`);
  const regexLine = "        set found [regexp {before[} input]";
  const regexRule = [
    "gtm rule /Common/report_regex {",
    "    when DNS_REQUEST {",
    regexLine,
    "        DNS::scrape",
    "    }",
    "}",
  ];
  const searchLine =
    "        set found [lsearch -exact [class names /Common/report_hosts] [HTTP::host]]";
  const searchRule = [
    "ltm rule /Common/report_search {",
    "    when HTTP_REQUEST {",
    searchLine,
    "    }",
    "}",
  ];
  const searchGroup = [
    "ltm data-group internal /Common/report_hosts {",
    "    type string",
    "    records { www.example.com { } }",
    "}",
  ];
  const filename = basename(fixture);
  const line = source.split(/\r\n|\r|\n/).length + 3;
  const column = regexLine.indexOf("[}") + 1;
  const searchLocation = `${filename}:${line + regexRule.length}:${searchLine.indexOf("class names") + 1}`;
  await page.setInputFiles("#picker", {
    name: filename,
    mimeType: "text/plain",
    buffer: Buffer.from([source, ...regexRule, ...searchRule, ...searchGroup, ""].join("\n")),
  });
  await page.getByText("CVE applicability (VEX)", { exact: true }).click();
  await page.getByRole("button", { name: /click to paste JSON/ }).press("Enter");
  await page.locator("#vexRules").fill('{"note":"<img src=malicious>","enabled":true}');
  await page.locator("#vexRulesHighlight span").first().waitFor();
  assert.equal(await page.locator("#vexRulesHighlight img").count(), 0);
  assert.match(await page.locator("#vexRulesHighlight").textContent(), /<img src=malicious>/);
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  assert.ok(await page.locator("#vexRules").isHidden());

  const rules = JSON.stringify([{
    id: "CVE-2099-0001",
    advisory: "https://example.com/advisory",
    affected: [{ min: "16.1.0", before: "16.1.4" }],
    requires: [{ kind: "module_provisioned", module: "ltm" }],
  }]);
  const transfer = await page.evaluateHandle((value) => {
    const data = new DataTransfer();
    data.items.add(new File([value], "advisories.json", { type: "application/json" }));
    return data;
  }, rules);
  await page.locator("#vexRulesOpen").dispatchEvent("drop", { dataTransfer: transfer });
  await page.getByRole("status").filter({ hasText: "advisories.json" }).waitFor();
  assert.equal(await page.locator("#vexRules").inputValue(), rules);
  await page.waitForFunction(
    () =>
      !(document.querySelector("#go") instanceof HTMLButtonElement) ||
      !document.querySelector("#go").disabled,
    undefined,
    { timeout: 30_000 },
  );
  await page.locator("#archAdv > summary").click();
  const estate = `estate report
device edge -title {Imported edge} -labels {report-source {${filename}}}
provider addresses -kind ipam -used-by {edge} -endpoint ipam.example.test
`;
  await page.locator("#manifest").fill(estate);
  const downloadPromise = page.waitForEvent("download", { timeout: 120_000 });
  await page.click("#go");
  const download = await downloadPromise;
  await page.waitForFunction(
    () =>
      document.querySelector("#status")?.textContent?.startsWith("done —") &&
      document.querySelector("#result")?.classList.contains("show"),
    undefined,
    { timeout: 120_000 },
  );
  if (!download.suggestedFilename().endsWith(".html"))
    throw new Error(`unexpected report filename: ${download.suggestedFilename()}`);
  const reportPath = await download.path();
  if (!reportPath) throw new Error("generated report download has no local path");
  const report = await readFile(reportPath, "utf8");
  const diagnostic = await page.evaluate(({ html, virtualServer }) => {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const hasVirtualServer = [...doc.querySelectorAll('.panel[data-panel="virtuals"] input[data-vs]')]
      .some((row) => row.getAttribute("data-vs") === `vs:${virtualServer}`);
    const row = [...doc.querySelectorAll(".config-diag")].find(
      (element) =>
        element.querySelector(".diag-code")?.textContent === "E208" &&
        element.querySelector(".diag-rule")?.textContent === "/Common/report_regex",
    );
    const link = row?.querySelector(".diag-rule");
    const anchor = link?.getAttribute("href")?.slice(1);
    const advisory = [...doc.querySelectorAll(".config-diag")].find(
      (element) =>
        element.querySelector(".diag-code")?.textContent === "IRULE2005" &&
        element.querySelector(".diag-rule")?.textContent ===
          "/Common/report_regex",
    );
    const search = [...doc.querySelectorAll(".config-diag")].find(
      (element) =>
        element.querySelector(".diag-code")?.textContent === "BIGIP6045" &&
        element.querySelector(".diag-rule")?.textContent === "/Common/report_search",
    );
    const searchAnchor = search
      ?.querySelector(".diag-rule")
      ?.getAttribute("href")
      ?.slice(1);
    return {
      hasVirtualServer,
      searchSeverity: search?.querySelector(".diag-severity")?.textContent,
      searchLocation: search?.querySelector(".diag-location")?.textContent,
      hasSearchTarget: !!searchAnchor && !!doc.getElementById(searchAnchor),
      severity: row?.querySelector(".diag-severity")?.textContent,
      location: row?.querySelector(".diag-location")?.textContent,
      hasTarget: !!anchor && !!doc.getElementById(anchor),
      advisorySeverity: advisory?.querySelector(".diag-severity")?.textContent,
      advisoryMessage: advisory?.querySelector(".diag-message")?.textContent,
      advisoryLink: advisory
        ?.querySelector('a[target="_blank"]')
        ?.getAttribute("href"),
    };
  }, { html: report, virtualServer });
  assert.ok(diagnostic.hasVirtualServer, `generated report is missing virtual server ${virtualServer}`);
  assert.equal(diagnostic.searchSeverity, "hint");
  assert.ok(
    diagnostic.searchLocation?.endsWith(searchLocation),
    diagnostic.searchLocation,
  );
  assert.ok(diagnostic.hasSearchTarget);
  if (
    diagnostic.severity !== "error" ||
    !diagnostic.location?.endsWith(`${filename}:${line}:${column}`) ||
    !diagnostic.hasTarget
  ) {
    throw new Error(
      `incorrect positioned GTM diagnostic: ${JSON.stringify(diagnostic)}`,
    );
  }
  if (
    diagnostic.advisorySeverity !== "warning" ||
    !diagnostic.advisoryMessage?.includes("CVE-2026-120722") ||
    !diagnostic.advisoryMessage?.includes("21.1.0.1") ||
    diagnostic.advisoryLink !== "https://my.f5.com/manage/s/article/K000163945"
  ) {
    throw new Error(`incorrect GTM advisory: ${JSON.stringify(diagnostic)}`);
  }

  const edited = await context.newPage();
  edited.on("pageerror", (error) => problems.push(`report page error: ${error.message}`));
  await edited.setContent(report);
  await edited.getByText("Imported edge", { exact: true }).first().waitFor();
  await edited.locator(".arch-editor > summary").click();
  const editor = edited.locator(".arch-editor");
  const exportDefinition = estate.replace("Imported edge", "Edited edge");
  await editor.getByRole("textbox", { name: "Estate definition" }).fill(exportDefinition);
  await editor.getByRole("button", { name: "Apply" }).click();
  await editor.getByRole("status").filter({ hasText: "Estate preview updated." }).waitFor();
  await editor.getByRole("table", { name: "Devices" }).getByText("Edited edge").waitFor();
  await editor.getByRole("table", { name: "Service providers" }).getByText("addresses").waitFor();
  const estateDownload = edited.waitForEvent("download");
  await editor.getByRole("button", { name: "Export .tcl" }).click();
  const exported = await estateDownload;
  assert.equal(exported.suggestedFilename(), "estate.tcl");
  assert.equal(await readFile(await exported.path(), "utf8"), exportDefinition);
  await editor.getByRole("textbox", { name: "Estate definition" }).fill(exportDefinition.replace("-used-by {edge}", "-used-by {missing}"));
  await editor.getByRole("button", { name: "Apply" }).click();
  await editor.getByRole("status").filter({ hasText: /no device, group or role has the name missing/ }).waitFor();
  await editor.getByRole("table", { name: "Devices" }).getByText("Edited edge").waitFor();
  await editor.getByRole("button", { name: "Reset" }).click();
  assert.ok(await editor.getByRole("region", { name: "Estate preview" }).isHidden());
  await editor.locator(".arch-file").setInputFiles(await exported.path());
  await editor.getByRole("status").filter({ hasText: "Definition loaded." }).waitFor();
  assert.equal(await editor.getByRole("textbox", { name: "Estate definition" }).inputValue(), exportDefinition);
  await editor.getByRole("button", { name: "Apply" }).click();
  await editor.getByRole("table", { name: "Service providers" }).getByText("addresses").waitFor();

  await edited.getByRole("button", { name: /^Security/ }).click();
  await edited.getByRole("button", { name: "Review CVE-2099-0001" }).waitFor();
  await edited.getByRole("button", { name: "Add statement" }).click();
  await edited.getByLabel("CVE ID").fill("CVE-2099-0002");
  await edited.getByLabel("State", { exact: true }).selectOption("not_affected");
  await edited.getByLabel("Justification").selectOption("requires_configuration");
  const rationale = "Fixture evidence with </script> and /Common/example.";
  await edited.getByLabel("Evidence or rationale").fill(rationale);
  await edited.getByRole("button", { name: "Save statement" }).click();
  await edited.getByRole("button", { name: "Edit CVE-2099-0002" }).waitFor();

  const vexPromise = edited.waitForEvent("download");
  await edited.getByRole("button", { name: "Export report VEX" }).click();
  const vexPath = await (await vexPromise).path();
  const vex = JSON.parse(await readFile(vexPath, "utf8"));
  const statement = vex.vulnerabilities.find((finding) => finding.id === "CVE-2099-0002");
  assert.equal(vex.specVersion, "1.6");
  assert.equal(statement.affects[0].ref, vex.components[0]["bom-ref"]);
  assert.equal(statement.analysis.detail, rationale);

  const revisedPromise = edited.waitForEvent("download");
  await edited.getByRole("button", { name: "Download updated report" }).click();
  const revisedPath = await (await revisedPromise).path();
  const reopened = await context.newPage();
  reopened.on("pageerror", (error) => problems.push(`reopened report error: ${error.message}`));
  await reopened.setContent(await readFile(revisedPath, "utf8"));
  await reopened.getByRole("button", { name: /^Security/ }).click();
  await reopened.getByRole("button", { name: "Edit CVE-2099-0002" }).click();
  assert.equal(await reopened.getByLabel("Evidence or rationale").inputValue(), rationale);
  await reopened.close();
  await edited.close();

  await verifyLiveReport(browser);

  if (problems.length > 0) throw new Error(problems.join("\n"));
  console.log(
    `BIG-IP report generator generated ${download.suggestedFilename()} from a config fixture (${version})`,
  );
} catch (error) {
  if (problems.length > 0) console.error(problems.join("\n"));
  throw error;
} finally {
  await context.close();
  await browser.close();
  await new Promise((done) => server.close(done));
}

async function verifyLiveReport(browser) {
  const temp = await mkdtemp(join(tmpdir(), "report-live-browser-"));
  const keyFile = join(temp, "key.pem");
  const certFile = join(temp, "cert.pem");
  let reportServer, deviceServer, context, proxy;
  try {
    execFileSync("openssl", [
      "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
      "-subj", "/CN=localhost", "-addext", "subjectAltName=IP:127.0.0.1",
      "-keyout", keyFile, "-out", certFile,
    ], { stdio: "ignore" });
    const tls = { key: await readFile(keyFile), cert: await readFile(certFile) };
    reportServer = await serve(tls);
    const reportOrigin = `https://127.0.0.1:${reportServer.address().port}`;
    const requests = [];
    let allowPreflight = false;
    deviceServer = await listen(createTlsServer(tls, (request, response) => {
      requests.push({ url: request.url, method: request.method, headers: request.headers });
      if (request.method === "OPTIONS") {
        if (!allowPreflight) return response.writeHead(401).end();
        if (request.headers.origin !== reportOrigin ||
            request.headers["access-control-request-method"] !== "GET") {
          return response.writeHead(403).end();
        }
        response.setHeader("Access-Control-Allow-Origin", reportOrigin);
        return response.writeHead(204, {
          "Access-Control-Allow-Methods": "GET",
          "Access-Control-Allow-Headers": "x-f5-auth-token, authorization",
        }).end();
      }
      if (request.method !== "GET") return response.writeHead(405).end();
      if (!request.headers.authorization && !request.headers["x-f5-auth-token"]) {
        return response.writeHead(401).end();
      }
      if (request.headers.origin === reportOrigin) {
        response.setHeader("Access-Control-Allow-Origin", reportOrigin);
      }
      const path = request.url.split("?")[0].slice("/mgmt/tm/".length);
      const kind = path.replaceAll("/", ":");
      const resource = path.split("/").at(-1);
      const items = path === "ltm/virtual" ? [{
        name: "live_listener",
        partition: "Common",
        fullPath: "/Common/live_listener",
        destination: "/Common/192.0.2.10:443",
        ipProtocol: "tcp",
      }] : [];
      const json = path === "sys/version" ? {
        entries: { device: { nestedStats: { entries: {
          Version: { description: "21.1.0.4" },
          Build: { description: "0.0.3" },
        } } } },
      } : { kind: `tm:${kind}:${resource}collectionstate`, items, totalItems: items.length };
      response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(json));
    }));
    const deviceOrigin = `https://127.0.0.1:${deviceServer.address().port}`;
    context = await browser.newContext({ acceptDownloads: true, ignoreHTTPSErrors: true });
    const page = await context.newPage();
    const outside = [];
    page.on("request", (request) => {
      const origin = new URL(request.url()).origin;
      if (origin !== reportOrigin && origin !== deviceOrigin) outside.push(origin);
    });
    await page.goto(`${reportOrigin}/bigip-report-generator/?live`, { waitUntil: "load" });
    await page.getByLabel("BIG-IP or local proxy URL").fill(deviceOrigin);
    // A native client can read the endpoint even while its browser preflight
    // returns 401. APIRequestContext has no browser CORS enforcement.
    const nativeRead = await context.request.get(`${deviceOrigin}/mgmt/tm/sys/version`, {
      headers: { "X-F5-Auth-Token": "test-token" },
    });
    assert.equal(nativeRead.status(), 200);
    requests.length = 0;
    await page.getByLabel("Token", { exact: true }).fill("test-token");
    await page.getByRole("button", { name: "Read configuration" }).click();
    await page.locator("#liveStatus").filter({ hasText: "Could not reach BIG-IP." }).waitFor();
    assert.deepEqual(requests.map(({ method }) => method), ["OPTIONS"]);
    assert.equal(requests[0].headers["x-f5-auth-token"], undefined);
    requests.length = 0;
    allowPreflight = true;
    await page.getByLabel("Token", { exact: true }).fill("test-token");
    await page.getByRole("button", { name: "Read configuration" }).click();
    try {
      await page.locator("#liveStatus").filter({ hasText: "Snapshot ready." }).waitFor({ timeout: 40_000 });
    } catch (error) {
      throw new Error(await page.locator("#liveStatus").textContent(), { cause: error });
    }
    assert.equal(await page.getByLabel("Token", { exact: true }).inputValue(), "");
    assert.equal(await page.locator("meta[http-equiv=Content-Security-Policy]").last().getAttribute("content"),
      `connect-src ${deviceOrigin}`);
    const tokenRequests = requests.splice(0);
    assert.ok(tokenRequests.filter(({ method }) => method === "GET").length >= 8);
    assert.ok(tokenRequests.every(({ url, method, headers }) =>
      url.startsWith("/mgmt/tm/") &&
      (method === "OPTIONS" ? !headers["x-f5-auth-token"] :
        method === "GET" && headers["x-f5-auth-token"] === "test-token")));

    await page.getByLabel("Authentication").selectOption("basic");
    await page.getByLabel("Username", { exact: true }).fill("reader");
    await page.getByLabel("Password", { exact: true }).fill("test-password");
    await page.getByRole("button", { name: "Read configuration" }).click();
    await page.locator("#liveStatus").filter({ hasText: "Snapshot ready." }).waitFor();
    assert.equal(await page.getByLabel("Password", { exact: true }).inputValue(), "");
    const downloaded = page.waitForEvent("download", { timeout: 120_000 });
    await page.click("#go");
    const liveReport = await readFile(await (await downloaded).path(), "utf8");
    assert.match(liveReport, /live_listener/);
    assert.match(liveReport, /iControl REST snapshot/);
    assert.ok(!liveReport.includes("test-token"));
    assert.ok(!liveReport.includes("test-password"));
    assert.deepEqual(outside, []);
    assert.ok(requests.filter(({ method }) => method === "GET").length >= 8);
    assert.ok(requests.every(({ url, method, headers }) =>
      url.startsWith("/mgmt/tm/") &&
      (method === "OPTIONS" ? !headers.authorization :
        method === "GET" && headers.authorization === `Basic ${Buffer.from("reader:test-password").toString("base64")}`)));
    const script = join(here, "..", "..", "..", "scripts", "live_report_proxy.py");
    proxy = spawn("python3", [script, "--upstream", deviceOrigin, "--ca", certFile,
      "--origin", reportOrigin, "--port", "0"], { stdio: ["ignore", "pipe", "inherit"] });
    const output = await Promise.race([
      once(proxy.stdout, "data").then(([data]) => String(data)),
      once(proxy, "exit").then(([code]) => { throw new Error(`The report proxy exited with status ${code}`); }),
    ]);
    const proxyOrigin = /http:\/\/127\.0\.0\.1:\d+/.exec(output)?.[0];
    assert.ok(proxyOrigin, output);

    requests.length = 0;
    const rejected = [
      { path: "/mgmt/tm/sys/version", origin: "https://unrelated.example", method: "GET" },
      { path: "/mgmt/tm/sys/version?command=save", origin: reportOrigin, method: "GET" },
      { path: "/mgmt/tm/util/bash", origin: reportOrigin, method: "GET" },
      { path: "/mgmt/tm/sys/version", origin: reportOrigin, method: "POST" },
    ];
    for (const { path, origin, method } of rejected) {
      const result = await context.request.fetch(proxyOrigin + path, {
        method, headers: { Origin: origin, "X-F5-Auth-Token": "test-token" },
      });
      assert.ok(result.status() >= 400);
    }
    assert.deepEqual(requests, []);

    const localPage = await context.newPage();
    await localPage.goto(`${reportOrigin}/bigip-report-generator/?live`, { waitUntil: "load" });
    await localPage.getByLabel("BIG-IP or local proxy URL").fill(proxyOrigin);
    await localPage.getByLabel("Token", { exact: true }).fill("test-token");
    await localPage.getByRole("button", { name: "Read configuration" }).click();
    try {
      await localPage.locator("#liveStatus").filter({ hasText: "Snapshot ready." }).waitFor({ timeout: 40_000 });
    } catch (error) {
      throw new Error(await localPage.locator("#liveStatus").textContent(), { cause: error });
    }
    assert.equal(requests.length, 8);
    assert.ok(requests.every(({ method, headers }) =>
      method === "GET" && headers["x-f5-auth-token"] === "test-token" && !headers.origin));
    const proxyDownload = localPage.waitForEvent("download", { timeout: 120_000 });
    await localPage.click("#go");
    const proxyReport = await readFile(await (await proxyDownload).path(), "utf8");
    assert.match(proxyReport, /live_listener/);
    assert.ok(!proxyReport.includes("test-token"));
  } finally {
    proxy?.kill();
    await context?.close();
    for (const server of [reportServer, deviceServer]) {
      if (server) await new Promise((done) => server.close(done));
    }
    await rm(temp, { recursive: true, force: true });
  }
}
