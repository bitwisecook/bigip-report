// Copyright (C) 2026 James Deucker (bitwisecook) <https://github.com/bitwisecook>
// SPDX-License-Identifier: MIT

export const DSL_GUIDE = `# Start with the BIG-IP Control estate header.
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

// Match the SDK text writer when a filename contains Tcl delimiters.
export function estateWord(word: string): string {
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
  return Array.from(word, c => {
    if (c === "\n") return "\\n";
    if (c === "\r") return "\\r";
    if (c === "\t") return "\\t";
    return special.test(c) || c === "#" ? "\\" + c : c;
  }).join("");
}
