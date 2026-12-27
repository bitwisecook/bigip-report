// Copyright (C) 2026 James Deucker (bitwisecook) <https://github.com/bitwisecook>
// SPDX-License-Identifier: MIT

import { DSL_GUIDE, estateWord } from "./guide";

interface Architecture {
  graph?: string;
  manifestError?: string;
  devices?: { label: string; role: string; tier: number }[];
  links?: { fromLabel: string; toLabel: string; label?: string }[];
  providers?: {
    name: string;
    kind: string;
    site?: string;
    endpoint?: string;
    on?: string[];
    usedBy?: string[];
  }[];
  zones?: { name: string; cidrs: string[] }[];
  interfaces?: { device: string; name: string; zone?: string; address?: string }[];
  dnsZones?: { name: string; zone?: string; file?: string }[];
  maps?: {
    cidrNames?: { cidr: string; label: string }[];
    serviceMap?: string;
    natMap?: string;
  };
}

interface Model {
  devices?: { name?: string }[];
  architecture?: Architecture;
}

interface Engine {
  (bytes: Uint8Array): Promise<unknown>;
  build_architecture(devices: string, estate: string): string;
}

// wasm-bindgen's no-modules glue declares a global lexical binding.
// A failed script can leave the binding in the temporal dead zone.
declare const wasm_bindgen: Engine | undefined;

const runtime = window as Window & {
  __f5qReady?: Promise<unknown>;
  ElkGraph?: { render(host: HTMLElement, graph: unknown, opts: unknown): Promise<void> };
};

function embeddedEngine(): Engine | undefined {
  try {
    return typeof wasm_bindgen === "function" &&
      typeof wasm_bindgen.build_architecture === "function"
      ? wasm_bindgen
      : undefined;
  } catch {
    return undefined;
  }
}

function table(
  title: string,
  columns: string[],
  rows: (string | number | undefined)[][],
): HTMLElement {
  const box = document.createElement("div");
  box.className = "tablewrap";
  const table = document.createElement("table");
  table.className = "grid";
  table.createCaption().textContent = title;
  const header = table.createTHead().insertRow();
  for (const column of columns) {
    const th = document.createElement("th");
    th.scope = "col";
    th.textContent = column;
    header.append(th);
  }
  const body = table.createTBody();
  for (const row of rows) {
    const tr = body.insertRow();
    for (const value of row) tr.insertCell().textContent = String(value ?? "—") || "—";
  }
  box.append(table);
  return box;
}

function previewTables(architecture: Architecture): HTMLElement[] {
  const tables: HTMLElement[] = [];
  const add = (title: string, columns: string[], rows?: (string | number | undefined)[][]) => {
    if (rows?.length) tables.push(table(title, columns, rows));
  };
  add("Devices", ["Device", "Role", "Tier"], architecture.devices?.map(d => [d.label, d.role, d.tier]));
  add("Links", ["From", "To", "Title"], architecture.links?.map(l => [l.fromLabel, l.toLabel, l.label]));
  add("Service providers", ["Provider", "Kind", "Site", "Hosted on", "Endpoint", "Used by"],
    architecture.providers?.map(p => [p.name, p.kind, p.site, p.on?.join(", "), p.endpoint, p.usedBy?.join(", ")]));
  add("Network zones", ["Zone", "Networks"], architecture.zones?.map(z => [z.name, z.cidrs.join(", ")]));
  add("Interfaces", ["Device", "Interface", "Zone", "Address"],
    architecture.interfaces?.map(i => [i.device, i.name, i.zone, i.address]));
  add("DNS zones", ["Zone", "Network zone", "Input file"], architecture.dnsZones?.map(z => [z.name, z.zone, z.file]));
  add("Network names", ["Network", "Name"], architecture.maps?.cidrNames?.map(c => [c.cidr, c.label]));
  add("Enrichment input files", ["Map", "File"], [
    ["Service", architecture.maps?.serviceMap],
    ["NAT", architecture.maps?.natMap],
  ].filter(([, file]) => file));
  return tables;
}

function storageKey(input: string): string {
  const id = document.documentElement.getAttribute("data-report-id")?.trim();
  if (id) return `f5arch:${id}`;
  // Native reports can omit an explicit ID. Use the embedded model to keep
  // unrelated reports on the same origin from sharing one saved definition.
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) hash = Math.imul(hash ^ input.charCodeAt(i), 16777619);
  return `f5arch:model:${input.length}:${(hash >>> 0).toString(16)}`;
}

function savedDefinition(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function save(key: string, text?: string): void {
  try {
    if (text === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, text);
  } catch {
    // The preview also works when browser storage is unavailable.
  }
}

export function initArchEditor(): void {
  // The topology script precedes the embedded query engine in the HTML.
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initArchEditor, { once: true });
    return;
  }
  const input = document.getElementById("f5-model")?.textContent;
  if (!input) return;
  let model: Model;
  try {
    model = JSON.parse(input) as Model;
  } catch {
    return;
  }
  if (!model.architecture) return;
  const architecture = document.getElementById("architecture");
  const anchor = architecture ?? document.querySelector(".device, .f5q-manual");
  if (!anchor) return;

  const key = storageKey(input);
  const saved = savedDefinition(key);
  const starter = ["estate report", ...(model.devices ?? []).flatMap(device =>
    device.name ? [`device ${estateWord(device.name)}`] : []
  )].join("\n") + "\n";
  const section = document.createElement("details");
  section.className = "arch-editor";
  section.innerHTML = `
    <summary>Edit estate architecture</summary>
    <p class="arch-editor-hint">Use the BIG-IP Control estate DSL. Apply updates the preview.
      Export saves the definition for the report generator.</p>
    <textarea class="arch-editor-ta" aria-label="Estate definition" spellcheck="false" rows="12"></textarea>
    <div class="arch-editor-actions">
      <button type="button" class="arch-apply">Apply</button>
      <button type="button" class="arch-load">Load .tcl</button>
      <input type="file" class="arch-file" accept=".tcl,.txt,text/plain" hidden>
      <button type="button" class="arch-export">Export .tcl</button>
      <button type="button" class="arch-reset">Reset</button>
      <span class="arch-editor-status" role="status"></span>
    </div>
    <details class="arch-editor-guide"><summary>Estate DSL example</summary><pre></pre></details>
    <section class="arch-preview" aria-label="Estate preview" hidden></section>`;
  anchor.parentNode?.insertBefore(section, architecture ? anchor.nextSibling : anchor);

  const area = section.querySelector<HTMLTextAreaElement>(".arch-editor-ta")!;
  const status = section.querySelector<HTMLElement>(".arch-editor-status")!;
  const preview = section.querySelector<HTMLElement>(".arch-preview")!;
  const apply = section.querySelector<HTMLButtonElement>(".arch-apply")!;
  const reset = section.querySelector<HTMLButtonElement>(".arch-reset")!;
  const payload = document.getElementById("f5-wasm")?.textContent?.trim();
  const engine = embeddedEngine();
  area.value = saved ?? starter;
  section.querySelector<HTMLElement>(".arch-editor-guide pre")!.textContent = DSL_GUIDE;
  if (!engine || !payload) {
    apply.disabled = true;
    status.textContent = "The embedded query engine is required to preview changes.";
  }

  reset.addEventListener("click", () => {
    area.value = starter;
    preview.hidden = true;
    preview.replaceChildren();
    save(key);
    status.textContent = "Preview reset.";
  });

  const file = section.querySelector<HTMLInputElement>(".arch-file")!;
  section.querySelector<HTMLButtonElement>(".arch-load")!.addEventListener("click", () => file.click());
  file.addEventListener("change", async () => {
    const source = file.files?.[0];
    if (!source) return;
    try {
      area.value = await source.text();
      status.textContent = "Definition loaded. Apply to preview it.";
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : String(error);
    } finally {
      file.value = "";
    }
  });

  section.querySelector<HTMLButtonElement>(".arch-export")!.addEventListener("click", () => {
    const text = area.value.trimEnd();
    if (!text.trim()) {
      status.textContent = "Enter an estate definition to export it.";
      return;
    }
    const url = URL.createObjectURL(new Blob([text + "\n"], { type: "text/plain" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "estate.tcl";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  async function applyDefinition(): Promise<void> {
    if (!engine || !payload) return;
    const text = area.value;
    if (!text.trim()) {
      status.textContent = "Enter an estate definition to preview it.";
      return;
    }
    apply.disabled = reset.disabled = true;
    try {
      runtime.__f5qReady ??= engine(Uint8Array.from(atob(payload), b => b.charCodeAt(0)));
      await runtime.__f5qReady;
      const result = JSON.parse(engine.build_architecture(JSON.stringify(model.devices ?? []), text)) as Architecture;
      if (result.manifestError) throw new Error(result.manifestError);

      const diagram = document.createElement("div");
      diagram.className = "arch-diagram diag-host";
      preview.hidden = false;
      preview.replaceChildren(diagram, ...previewTables(result));
      if (result.graph && runtime.ElkGraph) {
        await runtime.ElkGraph.render(diagram, JSON.parse(result.graph), { dir: "RIGHT", svgClass: "elk-report" });
      }
      save(key, text);
      status.textContent = "Estate preview updated.";
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : String(error);
    } finally {
      apply.disabled = reset.disabled = false;
    }
  }

  apply.addEventListener("click", () => void applyDefinition());
  if (saved?.trim()) void applyDefinition();
}
