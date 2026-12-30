// SPDX-License-Identifier: MIT
// Generated from frontend/src — DO NOT EDIT; edit the .ts source.
"use strict";
(() => {
  // src/vex/advisory-rules-editor.ts
  var MAX_RULES_BYTES = 1024 * 1024;
  var SIZE_ERROR = "The advisory rules exceed the 1 MiB limit.";
  function advisoryRulesEditor(backend, byId2) {
    const target = byId2("vexRulesTarget");
    const open = byId2("vexRulesOpen");
    const editor = byId2("vexRulesEditor");
    const input = byId2("vexRules");
    const highlight = byId2("vexRulesHighlight");
    const clear = byId2("vexRulesClear");
    const picker = byId2("vexRulesFile");
    const status = byId2("vexRulesStatus");
    let fileRevision = 0;
    let reading = false;
    let timer;
    let request;
    function reveal() {
      open.hidden = true;
      editor.hidden = false;
      clear.hidden = false;
      input.focus();
    }
    function syncScroll() {
      highlight.scrollTop = input.scrollTop;
      highlight.scrollLeft = input.scrollLeft;
    }
    function updateHighlight() {
      clearTimeout(timer);
      request?.abort();
      editor.classList.remove("highlighted");
      highlight.replaceChildren();
      const source = input.value;
      if (!source.trim()) return;
      if (new TextEncoder().encode(source).length > MAX_RULES_BYTES) {
        status.textContent = SIZE_ERROR;
        return;
      }
      const controller = new AbortController();
      request = controller;
      timer = setTimeout(async () => {
        try {
          const html = await backend.highlightAdvisoryJson(source, controller.signal);
          if (!html || controller.signal.aborted) return;
          highlight.innerHTML = html;
          editor.classList.add("highlighted");
          syncScroll();
        } catch {
        }
      }, 140);
    }
    async function load(files) {
      if (!files?.length) return;
      const revision = ++fileRevision;
      reading = false;
      try {
        if (files.length !== 1) throw new Error("Choose one advisory rules file.");
        const file = files[0];
        if (file.size > MAX_RULES_BYTES) throw new Error(SIZE_ERROR);
        reading = true;
        status.textContent = "Reading advisory rules\u2026";
        const source = await file.text();
        if (revision !== fileRevision) return;
        if (!source.trim()) throw new Error("The advisory rules file is empty.");
        input.value = source;
        status.textContent = file.name;
        reveal();
        updateHighlight();
      } catch (error) {
        if (revision === fileRevision) {
          status.textContent = error instanceof Error ? error.message : "Could not read the file.";
        }
      } finally {
        if (revision === fileRevision) reading = false;
      }
    }
    open.addEventListener("click", reveal);
    byId2("vexRulesChoose").addEventListener("click", () => picker.click());
    picker.addEventListener("change", () => {
      void load(picker.files);
      picker.value = "";
    });
    clear.addEventListener("click", () => {
      ++fileRevision;
      reading = false;
      input.value = "";
      status.textContent = "";
      updateHighlight();
      editor.hidden = true;
      clear.hidden = true;
      open.hidden = false;
      open.focus();
    });
    input.addEventListener("input", () => {
      ++fileRevision;
      reading = false;
      status.textContent = "";
      updateHighlight();
    });
    input.addEventListener("scroll", syncScroll, { passive: true });
    target.addEventListener("dragover", (event) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      target.classList.add("drag");
    });
    target.addEventListener("dragleave", (event) => {
      if (!(event.relatedTarget instanceof Node) || !target.contains(event.relatedTarget)) {
        target.classList.remove("drag");
      }
    });
    target.addEventListener("drop", (event) => {
      target.classList.remove("drag");
      if (!event.dataTransfer?.files.length) return;
      event.preventDefault();
      void load(event.dataTransfer.files);
    });
    return {
      value() {
        if (reading) throw new Error("Wait for the advisory rules file to load.");
        if (new TextEncoder().encode(input.value).length > MAX_RULES_BYTES) {
          throw new Error(SIZE_ERROR);
        }
        return input.value.trim() ? input.value : void 0;
      }
    };
  }

  // src/pages/live-bigip.ts
  var MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
  var MAX_CAPTURE_BYTES = 64 * 1024 * 1024;
  var MAX_REQUESTS = 256;
  function managementOrigin(value) {
    let url;
    try {
      url = new URL(value.trim());
    } catch {
      throw new Error("Enter a BIG-IP management URL starting with https://.");
    }
    const loopback = url.protocol === "http:" && url.hostname === "127.0.0.1";
    if (!loopback && url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash || url.origin === location.origin) {
      throw new Error("Enter a BIG-IP HTTPS management address or the local report proxy address.");
    }
    return url.origin;
  }
  function restrictConnections(source) {
    const policy = document.createElement("meta");
    policy.httpEquiv = "Content-Security-Policy";
    policy.content = `connect-src ${source}`;
    document.head.append(policy);
  }
  function requestHeaders(credentials) {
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
  async function collectLiveConfiguration(codec, origin, credentials) {
    const headers = requestHeaders(credentials);
    let requested = 0;
    let received = 0;
    async function get(path) {
      const url = new URL(path, origin);
      if (!path.startsWith("/mgmt/tm/") || url.origin !== origin || !url.pathname.startsWith("/mgmt/tm/") || url.hash) {
        throw new Error("The driver requested a URL outside the selected BIG-IP management API.");
      }
      if (++requested > MAX_REQUESTS) throw new Error("This device exceeds the live request limit. Use an SCF or UCS file.");
      const signal = AbortSignal.timeout(2e4);
      let response;
      try {
        const options = {
          method: "GET",
          headers,
          credentials: "omit",
          redirect: "error",
          referrerPolicy: "no-referrer",
          cache: "no-store",
          signal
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
        for (; ; ) {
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
    const text = [`#TMSH-VERSION: ${codec.live_rest_version(version.body)}
`];
    const missing = [];
    const kinds = JSON.parse(codec.live_rest_kinds());
    for (const kind of kinds) {
      const replies = /* @__PURE__ */ Object.create(null);
      for (; ; ) {
        const step = JSON.parse(codec.live_rest_step(kind, JSON.stringify(replies)));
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

  // src/arch/guide.ts
  var DSL_GUIDE = `# Start with the BIG-IP Control estate header.
estate checkout
site east
zone dmz
network 192.0.2.0/24 -zone dmz -site east -labels {report-cidr-name {Front end}}

# Use the estate device name. For an archive, report-source can identify the file.
device edge -site east -tier 0 -title {Edge} -labels {role ltm report-source edge.ucs}
device core -site east -tier 1 -labels {role ltm report-source core.ucs}
link edge core -title {Application traffic}
interface edge ext0 -zone dmz -address 192.0.2.10/24
provider address-plan -kind ipam -site east -used-by {edge} -endpoint ipam.example.test

# Report input files use namespaced custom items. DNS ownership uses the SDK DSL.
dns-zone example.test -by edge
custom report/dns-zone-file example.test -labels {file example.zone zone dmz}
custom report/service-map overrides -labels {file services.csv}
custom report/nat-map translations -labels {file nat.csv}
`;
  function estateWord(word) {
    if (!word) return "{}";
    const special = /[\s{}[\]$;"\\]/;
    if (!special.test(word) && !word.startsWith("#")) return word;
    let depth = 0;
    let balanced = !word.includes("\\");
    for (const c of word) {
      if (c === "{") depth++;
      if (c === "}") depth--;
      if (depth < 0) balanced = false;
    }
    if (balanced && depth === 0) return `{${word}}`;
    return Array.from(word, (c) => {
      if (c === "\n") return "\\n";
      if (c === "\r") return "\\r";
      if (c === "	") return "\\t";
      return special.test(c) || c === "#" ? "\\" + c : c;
    }).join("");
  }

  // src/report-backend.ts
  var WasmBackend = class {
    constructor(wasm, wasmBytes) {
      this.wasm = wasm;
      this.initPromise = Promise.resolve(wasm(wasmBytes)).then(() => void 0);
    }
    ready() {
      return this.initPromise;
    }
    async engineVersion() {
      await this.initPromise;
      return this.wasm.engine_version();
    }
    async highlightAdvisoryJson(source, signal) {
      await this.initPromise;
      signal.throwIfAborted();
      return this.wasm.highlight_advisory_json(source);
    }
    async collectLive(origin, credentials) {
      await this.initPromise;
      return collectLiveConfiguration(this.wasm, origin, credentials);
    }
    async extractAll(files, passphrase) {
      return Promise.all(
        files.map(async (f) => {
          const bytes = new Uint8Array(await f.arrayBuffer());
          try {
            const scf = this.wasm.extract_source(f.name, bytes, passphrase);
            return { name: f.name, scf, bytes };
          } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            if (/passphrase/i.test(msg)) {
              throw new Error(`${f.name}: this UCS is encrypted \u2014 enter its passphrase above.`);
            }
            throw new Error(`${f.name}: ${msg}`);
          }
        })
      );
    }
    async probe(files, passphrase) {
      await this.initPromise;
      const items = await this.extractAll(files, passphrase);
      const secretCount = items.reduce((a, s) => a + this.wasm.secret_count(s.scf), 0);
      return { secretCount };
    }
    async generate(files, opts) {
      await this.initPromise;
      let items = await this.extractAll(files, opts.passphrase);
      const secretTotal = items.reduce((a, s) => a + this.wasm.secret_count(s.scf), 0);
      const certFiles = {};
      const forensicFiles = {};
      for (const it of items) {
        try {
          certFiles[it.name] = JSON.parse(
            this.wasm.extract_cert_files(it.name, it.bytes, opts.passphrase, it.scf)
          );
        } catch {
        }
        try {
          forensicFiles[it.name] = JSON.parse(
            this.wasm.extract_files(it.name, it.bytes, opts.passphrase)
          );
        } catch {
        }
      }
      if (opts.masterKey && secretTotal > 0) {
        items = items.map((s) => {
          try {
            return { name: s.name, scf: this.wasm.decrypt_secrets(s.scf, opts.masterKey), bytes: s.bytes };
          } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            throw new Error(`${msg} \u2014 check the base64 key from \`f5mku -K\`.`);
          }
        });
      }
      const sources = items.map((s) => [s.name, s.scf]);
      const html = this.wasm.generate_report(
        JSON.stringify(sources),
        JSON.stringify(certFiles),
        JSON.stringify(forensicFiles),
        JSON.stringify({
          title: opts.title,
          generatedAt: opts.generatedAt,
          embedConsole: opts.embedConsole,
          architectureManifest: opts.manifest,
          reportId: opts.reportId,
          settings: { ...opts.settings, vexRules: opts.vexRules, vexComplete: opts.vexComplete, showSecrets: opts.showSecrets }
        })
      );
      return { html, deviceCount: sources.length, locked: !!opts.showSecrets && secretTotal > 0 && !opts.masterKey };
    }
    async buildArchitecture(devicesJson, manifest) {
      await this.initPromise;
      if (!this.wasm.build_architecture) throw new Error("this engine build has no build_architecture");
      return this.wasm.build_architecture(devicesJson, manifest);
    }
    async manual(topic) {
      await this.initPromise;
      if (!this.wasm.manual) return "";
      return this.wasm.manual(topic);
    }
  };
  var ServerBackend = class {
    constructor(base = "") {
      this.base = base;
    }
    ready() {
      return Promise.resolve();
    }
    async engineVersion() {
      try {
        const r = await fetch(`${this.base}/version`);
        return r.ok ? (await r.text()).trim() : "";
      } catch {
        return "";
      }
    }
    async highlightAdvisoryJson(source, signal) {
      const response = await fetch(`${this.base}/highlight-advisory-json`, {
        method: "POST",
        headers: { "Content-Type": "text/plain; charset=utf-8" },
        body: source,
        signal
      });
      if (!response.ok) return void 0;
      return await response.json() ?? void 0;
    }
    form(files, opts) {
      const fd = new FormData();
      for (const f of files) fd.append("files", f, f.name);
      for (const [k, v] of Object.entries(opts)) {
        if (v !== void 0 && v !== null) fd.append(k, typeof v === "boolean" ? String(v) : String(v));
      }
      return fd;
    }
    async probe(files, passphrase) {
      const r = await fetch(`${this.base}/probe`, { method: "POST", body: this.form(files, { passphrase }) });
      if (!r.ok) throw new Error(await r.text());
      return await r.json();
    }
    async generate(files, opts) {
      const r = await fetch(`${this.base}/generate`, { method: "POST", body: this.form(files, opts) });
      if (!r.ok) throw new Error(await r.text());
      const deviceCount = parseInt(r.headers.get("X-Device-Count") || String(files.length), 10);
      const locked = r.headers.get("X-Secrets-Locked") === "1";
      return { html: await r.text(), deviceCount, locked };
    }
    async buildArchitecture(devicesJson, manifest) {
      const fd = new FormData();
      fd.append("devices", devicesJson);
      fd.append("manifest", manifest);
      const r = await fetch(`${this.base}/architecture`, { method: "POST", body: fd });
      if (!r.ok) throw new Error(await r.text());
      return r.text();
    }
    async manual(topic) {
      const r = await fetch(`${this.base}/manual?topic=${encodeURIComponent(topic)}`);
      return r.ok ? r.text() : "";
    }
  };
  var UnavailableBackend = class {
    constructor(reason) {
      this.reason = reason;
    }
    fail() {
      return Promise.reject(new Error(this.reason));
    }
    ready() {
      return this.fail();
    }
    engineVersion() {
      return this.fail();
    }
    highlightAdvisoryJson() {
      return this.fail();
    }
    probe() {
      return this.fail();
    }
    generate() {
      return this.fail();
    }
    buildArchitecture() {
      return this.fail();
    }
    manual() {
      return this.fail();
    }
  };
  function selectBackend() {
    const payload = document.getElementById("report-wasm");
    const inlined = payload && payload.textContent ? payload.textContent.trim() : "";
    if (inlined) {
      let wasmFn;
      try {
        wasmFn = typeof wasm_bindgen === "function" ? wasm_bindgen : void 0;
      } catch {
        wasmFn = void 0;
      }
      if (!wasmFn) {
        return new UnavailableBackend(
          "the in-browser report engine failed to load \u2014 reload the page (your configuration was not uploaded)"
        );
      }
      const bin = atob(inlined);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new WasmBackend(wasmFn, bytes);
    }
    return new ServerBackend("");
  }

  // src/pages/input.ts
  function byId(id) {
    const el = document.getElementById(id);
    if (!el) throw new Error(`missing #${id}`);
    return el;
  }
  var ROLES = ["auto", "gtm", "ltm", "afm"];
  var LS_MANIFEST = "f5report-arch-manifest";
  var LS_META = "f5report-arch-meta";
  var LS_SETTINGS = "f5report-settings";
  (function() {
    "use strict";
    const statusEl = byId("status");
    const goBtn = byId("go");
    const picker = byId("picker");
    const drop = byId("drop");
    const fileListEl = byId("fileList");
    const passEl = byId("pass");
    const passGroup = byId("passGroup");
    const passNote = byId("passNote");
    const titleEl = byId("title");
    const consoleEl = byId("console");
    const vexCompleteEl = byId("vexComplete");
    const resultEl = byId("result");
    const openTab = byId("openTab");
    const dlAgain = byId("dlAgain");
    const verEl = byId("ver");
    const manifestEl = byId("manifest");
    const mkuGroup = byId("mkuGroup");
    const mkuNote = byId("mkuNote");
    const frontMatterEl = byId("frontMatter");
    const copyrightEl = byId("copyright");
    const logoPreviewEl = byId("logoPreview");
    const logoClearBtn = byId("logoClear");
    let files = [];
    let logoDataUri = "";
    let meta = {};
    let lastUrl = null;
    let ready = false;
    const encState = /* @__PURE__ */ new WeakMap();
    const backend = selectBackend();
    const advisoryRules = advisoryRulesEditor(backend, byId);
    const liveSnapshots = /* @__PURE__ */ new WeakMap();
    if (backend instanceof WasmBackend && location.protocol === "https:") {
      const liveMode = new URLSearchParams(location.search).has("live");
      if (liveMode) {
        const panel = byId("liveBigip");
        const address = byId("liveAddress");
        const auth = byId("liveAuth");
        const token = byId("liveToken");
        const user = byId("liveUser");
        const password = byId("livePassword");
        const read = byId("liveRead");
        const status = byId("liveStatus");
        let allowedOrigin;
        byId("privacyOffline").hidden = true;
        byId("privacyLive").hidden = false;
        panel.hidden = false;
        panel.open = true;
        backend.ready().then(() => {
          read.disabled = false;
        }).catch(() => void 0);
        auth.addEventListener("change", () => {
          byId("liveTokenFields").hidden = auth.value !== "token";
          byId("liveBasicFields").hidden = auth.value !== "basic";
          token.value = "";
          password.value = "";
        });
        read.addEventListener("click", async () => {
          read.disabled = true;
          try {
            const origin = managementOrigin(address.value);
            if (!allowedOrigin) {
              restrictConnections(origin);
              allowedOrigin = origin;
              address.readOnly = true;
            }
            const credentials = auth.value === "token" ? { token: token.value.trim() } : { username: user.value.trim(), password: password.value };
            token.value = "";
            user.value = "";
            password.value = "";
            status.textContent = "Reading BIG-IP configuration\u2026";
            const { source, missing } = await backend.collectLive(origin, credentials);
            files = files.filter((file) => !liveSnapshots.has(file));
            liveSnapshots.set(source, missing);
            addFiles([source]);
            vexCompleteEl.checked = false;
            status.textContent = missing.length ? `Snapshot ready. Unavailable object types: ${missing.join(", ")}.` : "Snapshot ready. Select Generate report.";
          } catch (error) {
            status.textContent = error instanceof Error ? error.message : "The BIG-IP read failed.";
          } finally {
            read.disabled = false;
          }
        });
      } else {
        byId("liveLink").hidden = false;
      }
    }
    manifestEl.placeholder = DSL_GUIDE;
    function buildManifest() {
      const raw = manifestEl.value.trim();
      if (raw) return raw;
      const devices = [];
      files.forEach((f, index) => {
        const metadata = meta[f.name];
        const labels = `report-source ${estateWord(f.name)}`;
        const role = metadata?.role && metadata.role !== "auto" ? ` role ${estateWord(metadata.role)}` : "";
        const tier = metadata?.tier === "" || metadata?.tier == null ? NaN : Number(metadata.tier);
        if (role || Number.isInteger(tier)) {
          const level = Number.isInteger(tier) ? ` -tier ${tier}` : "";
          devices.push(`device input-${index + 1} -labels ${estateWord(labels + role)}${level}`);
        }
      });
      return devices.length ? ["estate report", ...devices].join("\n") : "";
    }
    function saveManifestState() {
      try {
        localStorage.setItem(LS_MANIFEST, manifestEl.value || "");
        localStorage.setItem(LS_META, JSON.stringify(meta));
      } catch {
      }
    }
    function restoreManifestState() {
      try {
        const m = localStorage.getItem(LS_MANIFEST);
        if (m) manifestEl.value = m;
        const mt = localStorage.getItem(LS_META);
        if (mt) meta = JSON.parse(mt) || {};
      } catch {
      }
    }
    const LOGO_URI = /^data:image\/[\w.+-]+;base64,[A-Za-z0-9+/=]*$/;
    function cleanLogoUri(uri) {
      const s = String(uri || "").replace(/[^\w+/=:;,.-]/g, "");
      return LOGO_URI.test(s) ? s : "";
    }
    function currentSettings() {
      return {
        frontMatter: frontMatterEl.value,
        copyright: copyrightEl.value,
        logo: logoDataUri
      };
    }
    function reflectLogo() {
      if (logoDataUri) {
        logoPreviewEl.src = logoDataUri;
        logoPreviewEl.style.display = "";
        logoClearBtn.style.display = "";
      } else {
        logoPreviewEl.removeAttribute("src");
        logoPreviewEl.style.display = "none";
        logoClearBtn.style.display = "none";
      }
    }
    function saveSettings() {
      try {
        localStorage.setItem(LS_SETTINGS, JSON.stringify(currentSettings()));
      } catch {
      }
    }
    function applySettings(s) {
      frontMatterEl.value = s.frontMatter || "";
      copyrightEl.value = s.copyright || "";
      logoDataUri = cleanLogoUri(s.logo);
      reflectLogo();
    }
    function restoreSettings() {
      try {
        const raw = localStorage.getItem(LS_SETTINGS);
        if (raw) applySettings(JSON.parse(raw));
      } catch {
      }
    }
    function setStatus(msg, cls) {
      statusEl.textContent = msg;
      statusEl.className = "status" + (cls ? " " + cls : "");
    }
    function fmtSize(n) {
      if (n < 1024) return n + " B";
      if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
      return (n / (1024 * 1024)).toFixed(1) + " MB";
    }
    function looksPgp(data) {
      if (data.length === 0) return false;
      const isWs = (b) => b === 32 || b === 9 || b === 10 || b === 12 || b === 13;
      let s = 0;
      while (s < data.length && isWs(data[s])) s++;
      const armor = "-----BEGIN PGP";
      if (data.length - s >= armor.length) {
        let armored = true;
        for (let k = 0; k < armor.length; k++) {
          if (data[s + k] !== armor.charCodeAt(k)) {
            armored = false;
            break;
          }
        }
        if (armored) return true;
      }
      const first = data[0];
      if ((first & 128) === 0) return false;
      const tag = (first & 64) !== 0 ? first & 63 : first >> 2 & 15;
      return tag === 1 || tag === 3 || tag === 9 || tag === 18;
    }
    async function isEncryptedUcs(file) {
      try {
        return looksPgp(new Uint8Array(await file.slice(0, 64).arrayBuffer()));
      } catch {
        return false;
      }
    }
    function renderFiles() {
      fileListEl.textContent = "";
      files.forEach((f, i) => {
        const li = document.createElement("li");
        const name = document.createElement("span");
        name.className = "name";
        name.textContent = f.name;
        const sz = document.createElement("span");
        sz.className = "sz";
        sz.textContent = fmtSize(f.size);
        const rm = document.createElement("button");
        rm.className = "rm";
        rm.title = "Remove";
        rm.setAttribute("aria-label", "Remove " + f.name);
        rm.textContent = "\u2715";
        rm.addEventListener("click", (e) => {
          e.stopPropagation();
          files.splice(i, 1);
          renderFiles();
        });
        li.appendChild(name);
        if (encState.get(f)) {
          const lk = document.createElement("span");
          lk.className = "lock";
          lk.title = "encrypted";
          lk.textContent = "\u{1F512}";
          li.appendChild(lk);
        }
        li.appendChild(sz);
        if (files.length > 1) {
          if (!meta[f.name]) meta[f.name] = { role: "auto", tier: "" };
          const mrec = meta[f.name];
          const role = document.createElement("select");
          role.className = "arch-role";
          role.title = "Device role";
          for (const r of ROLES) {
            const opt = document.createElement("option");
            opt.value = r;
            opt.textContent = r;
            if (r === mrec.role) opt.selected = true;
            role.appendChild(opt);
          }
          role.addEventListener("click", (e) => e.stopPropagation());
          role.addEventListener("change", () => {
            mrec.role = role.value;
            saveManifestState();
          });
          const tier = document.createElement("input");
          tier.type = "number";
          tier.min = "0";
          tier.className = "arch-tier";
          tier.placeholder = "tier";
          tier.title = "Tier (0 = front)";
          tier.value = mrec.tier;
          tier.addEventListener("click", (e) => e.stopPropagation());
          tier.addEventListener("input", () => {
            mrec.tier = tier.value;
            saveManifestState();
          });
          li.appendChild(role);
          li.appendChild(tier);
        }
        li.appendChild(rm);
        fileListEl.appendChild(li);
      });
      byId("archAdv").style.display = files.length ? "" : "none";
      updateReady();
    }
    function updateReady() {
      goBtn.disabled = !(ready && files.length > 0);
    }
    function addFiles(list) {
      for (const f of Array.from(list)) {
        if (!files.some((g) => g.name === f.name && g.size === f.size)) files.push(f);
      }
      renderFiles();
      void probeEncryption();
      void probeSecrets();
    }
    drop.addEventListener("click", () => picker.click());
    drop.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        picker.click();
      }
    });
    picker.addEventListener("change", () => {
      if (picker.files) addFiles(picker.files);
      picker.value = "";
    });
    ["dragenter", "dragover"].forEach(
      (ev) => drop.addEventListener(ev, (e) => {
        e.preventDefault();
        drop.classList.add("drag");
      })
    );
    ["dragleave", "drop"].forEach(
      (ev) => drop.addEventListener(ev, (e) => {
        e.preventDefault();
        drop.classList.remove("drag");
      })
    );
    drop.addEventListener("drop", (e) => {
      const dt = e.dataTransfer;
      if (dt && dt.files) addFiles(dt.files);
    });
    (function initManifestControls() {
      restoreManifestState();
      manifestEl.addEventListener("input", saveManifestState);
      byId("manifestFromFiles").addEventListener("click", () => {
        const keep = manifestEl.value;
        manifestEl.value = "";
        const gen = buildManifest();
        manifestEl.value = gen || keep;
        saveManifestState();
      });
      byId("manifestSave").addEventListener("click", () => {
        const text = manifestEl.value.trim() || buildManifest();
        if (!text) {
          setStatus("nothing to save \u2014 set roles/tiers or write a manifest", "err");
          return;
        }
        const blob = new Blob([text + "\n"], { type: "text/plain" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "architecture.tcl";
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1e3);
      });
      const fileInput = byId("manifestFile");
      byId("manifestLoad").addEventListener("click", () => fileInput.click());
      fileInput.addEventListener("change", () => {
        const f = fileInput.files && fileInput.files[0];
        if (!f) return;
        const r = new FileReader();
        r.onload = () => {
          manifestEl.value = String(r.result || "");
          saveManifestState();
        };
        r.readAsText(f);
        fileInput.value = "";
      });
      byId("manifestClear").addEventListener("click", () => {
        manifestEl.value = "";
        saveManifestState();
      });
    })();
    (function initSettingsControls() {
      restoreSettings();
      frontMatterEl.addEventListener("input", saveSettings);
      copyrightEl.addEventListener("input", saveSettings);
      const logoInput = byId("logoFile");
      byId("logoPick").addEventListener("click", () => logoInput.click());
      logoInput.addEventListener("change", () => {
        const f = logoInput.files && logoInput.files[0];
        if (!f) return;
        if (f.size > 512 * 1024) {
          setStatus("logo is larger than 512 KB \u2014 pick a smaller image", "err");
          logoInput.value = "";
          return;
        }
        const r = new FileReader();
        r.onload = () => {
          logoDataUri = String(r.result || "");
          reflectLogo();
          saveSettings();
        };
        r.readAsDataURL(f);
        logoInput.value = "";
      });
      logoClearBtn.addEventListener("click", () => {
        logoDataUri = "";
        reflectLogo();
        saveSettings();
      });
      byId("settingsExport").addEventListener("click", () => {
        const blob = new Blob([JSON.stringify(currentSettings(), null, 2) + "\n"], {
          type: "application/json"
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "f5report-settings.json";
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1e3);
      });
      const settingsFile = byId("settingsFile");
      byId("settingsImport").addEventListener("click", () => settingsFile.click());
      settingsFile.addEventListener("change", () => {
        const f = settingsFile.files && settingsFile.files[0];
        if (!f) return;
        const r = new FileReader();
        r.onload = () => {
          try {
            applySettings(JSON.parse(String(r.result || "{}")));
            saveSettings();
          } catch {
            setStatus("could not read that settings file", "err");
          }
        };
        r.readAsText(f);
        settingsFile.value = "";
      });
      byId("settingsClear").addEventListener("click", () => {
        applySettings({});
        saveSettings();
      });
    })();
    backend.ready().then(async () => {
      ready = true;
      try {
        const v = await backend.engineVersion();
        if (v) verEl.textContent = "v" + v;
      } catch {
      }
      setStatus("ready \u2014 pick a config to begin", "ok");
      updateReady();
      void probeSecrets();
    }).catch((e) => setStatus("failed to load the engine: " + String(e), "err"));
    passEl.addEventListener("input", () => void probeSecrets());
    function utcStamp() {
      const date = /* @__PURE__ */ new Date();
      const [day, time] = date.toISOString().split("T");
      const month = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" }).format(date);
      return `${day.slice(0, 4)}-${month}-${day.slice(8)} ${time.slice(0, 8)} UTC`;
    }
    function stampName() {
      const d = /* @__PURE__ */ new Date();
      const p = (n) => String(n).padStart(2, "0");
      return "bigip-report-" + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "-" + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds()) + ".html";
    }
    function reportId() {
      const c = window.crypto || {};
      return c.randomUUID ? c.randomUUID() : "r-" + Date.now().toString(36);
    }
    function revealPass(count) {
      passGroup.style.display = "";
      passNote.textContent = count + " encrypted UCS archive" + (count === 1 ? "" : "s") + " detected. Enter the passphrase to decrypt and read " + (count === 1 ? "it" : "them") + " \u2014 it stays in your browser and is never sent anywhere.";
    }
    async function probeEncryption() {
      let discovered = false;
      let count = 0;
      for (const f of files) {
        let enc = encState.get(f);
        if (enc === void 0) {
          enc = await isEncryptedUcs(f);
          encState.set(f, enc);
          if (enc) discovered = true;
        }
        if (enc) count++;
      }
      if (discovered) renderFiles();
      if (count > 0 && passGroup.style.display === "none") revealPass(count);
    }
    function revealMku(count) {
      mkuGroup.style.display = "";
      mkuNote.textContent = count + " encrypted secret" + (count === 1 ? "" : "s") + " detected (SSL private-key passphrases, \u2026). Enter the unit master key (f5mku -K) and select \u201CShow the values of secrets\u201D to see them in the report. Decryption happens here in your browser; the key is never sent anywhere.";
    }
    async function probeSecrets() {
      if (!ready || files.length === 0 || mkuGroup.style.display !== "none") return;
      try {
        const { secretCount } = await backend.probe(files, passEl.value || "");
        if (secretCount > 0) revealMku(secretCount);
      } catch {
      }
    }
    goBtn.addEventListener("click", () => {
      if (!ready || files.length === 0) return;
      resultEl.classList.remove("show");
      goBtn.disabled = true;
      statusEl.innerHTML = '<span class="spinner"></span> generating\u2026';
      setTimeout(() => {
        run().catch((e) => {
          setStatus(e instanceof Error ? e.message : String(e), "err");
          goBtn.disabled = false;
        });
      }, 30);
    });
    async function run() {
      const settings = currentSettings();
      const liveSources = files.filter((file) => liveSnapshots.has(file));
      if (liveSources.length) {
        const missing = liveSources.flatMap((file) => liveSnapshots.get(file) ?? []);
        const scope = "This report includes an iControl REST snapshot. It covers the software version, virtual servers, pools and members, nodes, iRules, TLS profiles and certificate metadata. The reads took place in sequence.";
        const gaps = missing.length ? ` Unavailable object types: ${missing.join(", ")}.` : "";
        settings.frontMatter = `${scope}${gaps}

${settings.frontMatter ?? ""}`;
      }
      const opts = {
        passphrase: passGroup.style.display === "none" ? "" : passEl.value,
        masterKey: mkuGroup.style.display === "none" ? "" : byId("mku").value.trim(),
        title: titleEl.value.trim() || "F5 BIG-IP Configuration Report",
        embedConsole: consoleEl.checked,
        manifest: buildManifest(),
        generatedAt: utcStamp(),
        reportId: reportId(),
        settings,
        vexRules: advisoryRules.value(),
        vexComplete: !liveSources.length && vexCompleteEl.checked,
        showSecrets: byId("showSecrets").checked
      };
      const res = await backend.generate(files, opts);
      if (res.locked) revealMku(1);
      deliver(res);
    }
    function deliver(res) {
      if (lastUrl) URL.revokeObjectURL(lastUrl);
      const blob = new Blob([res.html], { type: "text/html" });
      lastUrl = URL.createObjectURL(blob);
      const fname = stampName();
      const a = document.createElement("a");
      a.href = lastUrl;
      a.download = fname;
      document.body.appendChild(a);
      a.click();
      a.remove();
      openTab.href = lastUrl;
      dlAgain.href = lastUrl;
      dlAgain.download = fname;
      resultEl.classList.add("show");
      const sz = fmtSize(new Blob([res.html]).size);
      const extra = res.locked ? " \xB7 some secrets locked \u2014 enter the master key above to reveal" : "";
      setStatus(
        "done \u2014 " + res.deviceCount + " device" + (res.deviceCount === 1 ? "" : "s") + " \xB7 " + sz + extra,
        res.locked ? "" : "ok"
      );
      goBtn.disabled = false;
    }
  })();
})();
