// Ozet raporlayici: test x proje gecti/kaldi matrisi, bulgular ve olcumler -> e2e-output/summary.md

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { OUT } from "./helpers.mjs";

const MARK = { passed: "✓", failed: "✗", timedOut: "⏱", skipped: "–", interrupted: "!" };

export default class SummaryReporter {
  constructor() {
    this.rows = new Map();
    this.findings = [];
  }

  onTestEnd(test, result) {
    const project = test.parent.project()?.name || "?";
    const title = test.title;
    if (!this.rows.has(title)) this.rows.set(title, {});
    const flaky = result.retry > 0 && result.status === "passed";
    this.rows.get(title)[project] = (MARK[result.status] || result.status) + (flaky ? " (tekrar)" : "");
    for (const a of test.annotations) {
      if (a.type.startsWith("bulgu-")) this.findings.push({ severity: a.type.slice(6), project, test: title, message: a.description });
    }
    // Yeniden denenecek bir denemenin hatasi bulgu sayilmaz; son denemeninki sayilir.
    const willRetry = result.retry < test.retries && result.status !== "passed";
    if (!willRetry && (result.status === "failed" || result.status === "timedOut")) {
      this.findings.push({ severity: "test", project, test: title, message: (result.error?.message || "").split("\n")[0].replace(/\u001b\[[0-9;]*m/g, "") });
    }
  }

  onEnd(result) {
    mkdirSync(OUT, { recursive: true });
    const projects = [...new Set([...this.rows.values()].flatMap((r) => Object.keys(r)))].sort();
    const lines = [`# Tarayıcı testleri özeti`, "", `Sonuç: ${result.status} · ${new Date().toISOString()}`, ""];
    lines.push(`| Senaryo | ${projects.join(" | ")} |`, `|---|${projects.map(() => "---").join("|")}|`);
    for (const [title, row] of this.rows) lines.push(`| ${title} | ${projects.map((p) => row[p] || "").join(" | ")} |`);
    const order = { kritik: 0, yuksek: 1, orta: 2, dusuk: 3, test: 4 };
    this.findings.sort((a, b) => (order[a.severity] ?? 9) - (order[b.severity] ?? 9));
    lines.push("", "## Bulgular", "");
    for (const f of this.findings) lines.push(`- **${f.severity}** · ${f.project} · ${f.test}: ${f.message}`);
    const dir = join(OUT, "metrics");
    if (existsSync(dir)) {
      lines.push("", "## Ölçümler", "");
      for (const name of readdirSync(dir).sort()) {
        const m = JSON.parse(readFileSync(join(dir, name), "utf8"));
        if (m.metrics) lines.push(`- ${m.project} · ${m.test}: \`${JSON.stringify(m.metrics)}\``);
      }
    }
    writeFileSync(join(OUT, "summary.md"), lines.join("\n") + "\n");
    console.log(`\nÖzet: ${join(OUT, "summary.md")}`);
  }
}
