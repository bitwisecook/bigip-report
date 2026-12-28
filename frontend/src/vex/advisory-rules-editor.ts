// SPDX-License-Identifier: MIT

import type { ReportBackend } from "../report-backend";

const MAX_RULES_BYTES = 1024 * 1024;
const SIZE_ERROR = "The advisory rules exceed the 1 MiB limit.";

export function advisoryRulesEditor(
  backend: ReportBackend,
  byId: <T extends HTMLElement>(id: string) => T,
): { value(): string | undefined } {
  const target = byId("vexRulesTarget");
  const open = byId<HTMLButtonElement>("vexRulesOpen");
  const editor = byId("vexRulesEditor");
  const input = byId<HTMLTextAreaElement>("vexRules");
  const highlight = byId("vexRulesHighlight");
  const clear = byId<HTMLButtonElement>("vexRulesClear");
  const picker = byId<HTMLInputElement>("vexRulesFile");
  const status = byId("vexRulesStatus");

  let fileRevision = 0;
  let reading = false;
  let timer: ReturnType<typeof setTimeout>;
  let request: AbortController | undefined;

  function reveal(): void {
    open.hidden = true;
    editor.hidden = false;
    clear.hidden = false;
    input.focus();
  }

  function syncScroll(): void {
    highlight.scrollTop = input.scrollTop;
    highlight.scrollLeft = input.scrollLeft;
  }

  function updateHighlight(): void {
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
        // The Rust highlighter escapes input and adds only syntax class spans.
        highlight.innerHTML = html;
        editor.classList.add("highlighted");
        syncScroll();
      } catch {
        // Preserve the plain-text editor when highlighting is unavailable.
      }
    }, 140);
  }

  async function load(files: FileList | null): Promise<void> {
    if (!files?.length) return;
    const revision = ++fileRevision;
    reading = false;
    try {
      if (files.length !== 1) throw new Error("Choose one advisory rules file.");
      const file = files[0];
      if (file.size > MAX_RULES_BYTES) throw new Error(SIZE_ERROR);
      reading = true;
      status.textContent = "Reading advisory rules…";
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
  byId("vexRulesChoose").addEventListener("click", () => picker.click());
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
      return input.value.trim() ? input.value : undefined;
    },
  };
}
