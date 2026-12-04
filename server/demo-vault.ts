import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Build a fictional obsidian-mind vault ("Acme") for demos, screenshots, and tests.
 * Everything in it is invented. The same call always builds the same vault (deterministic random).
 * registry: also write om-projects.json, the optional project registry some om builds use.
 */
const DAY = 86_400_000;

const PROJECTS = {
  storefront: [
    "Checkout totals must be computed on the server, never in the browser",
    "Product images are served through the CDN resize endpoint, not the bucket URL",
    "Feature flags are read once per request and cached in the request context",
    "The cart cookie is SameSite=Lax so the payment redirect keeps the session",
    "Search results are cached for 60 seconds per locale",
    "Price strings come from the pricing service already formatted for the locale",
    "Playwright tests need the seed user from fixtures/users.json",
    "Server components cannot read the session cookie during static builds",
    "Discount codes are case insensitive and trimmed before lookup",
    "The sitemap is generated nightly and committed by the release bot",
    "Use the Money type for every amount; floats round wrong at checkout",
    "Translations live in the CMS, not in the repo",
    "Order confirmation emails are sent by the payments-api webhook, not the storefront",
    "Mobile Safari drops autofocus inside modals; focus the input after open",
    "Preview deploys use the staging payments keys",
    "The 404 page must not call the product API",
    "Analytics events are batched and sent on page hide",
    "Accessibility audit runs in CI with axe on five key pages",
    "Image alt text comes from the CMS media field",
    "The storefront reads stock levels from the read replica",
  ],
  "payments-api": [
    "Webhooks from the payment provider can arrive twice; handlers must be idempotent",
    "Refunds over 500 EUR need a second approver",
    "Retry failed captures with exponential backoff, max 5 tries",
    "The ledger is append only; corrections are new entries",
    "Currency conversion uses the rate at authorization time",
    "Test cards only work with the sandbox API key",
    "Payment intents expire after 24 hours",
    "Chargeback notices go to the finance channel, not engineering",
    "The reconciliation job runs at 02:00 UTC",
    "Never log full card numbers; the logger masks PAN-like strings",
    "Database migrations must be backward compatible for one release",
    "The provider rate limit is 100 requests per second per account",
    "Partial refunds keep the original payment intent id",
    "Tax is calculated by the tax service before authorization",
    "Payouts are batched daily and cannot be cancelled after 16:00",
    "Use the outbox table to publish payment events",
    "3-D Secure challenges time out after 10 minutes",
    "The invoice PDF renderer needs the font files in /assets/fonts",
  ],
  "mobile-app": [
    "Push tokens rotate; register the token on every app start",
    "The app reads feature flags from the bootstrap endpoint",
    "Deep links use the acme:// scheme and universal links for web",
    "Android back button must close sheets before leaving the screen",
    "Offline mode stores at most 200 orders",
    "Release builds strip console logs",
    "The keyboard covers inputs in sheets unless the sheet uses the safe area",
    "Biometric login falls back to the PIN after three failures",
    "App Store review needs a demo account in the review notes",
    "Images are cached for 7 days on device",
    "Crash reports include the last 20 navigation events",
    "The minimum supported iOS version is 16",
    "Background sync runs at most every 15 minutes",
    "Dark mode colors come from the shared design tokens",
    "OTA updates cannot change native modules",
    "Order status polling stops when the app is in the background",
  ],
  "data-pipeline": [
    "Event timestamps are stored in UTC; reports convert to the account timezone",
    "The daily revenue model reads from the ledger, not from orders",
    "Late events up to 48 hours are merged into the previous day",
    "Deleted accounts are removed from all tables within 30 days",
    "Backfills must run on the batch warehouse, not the reporting one",
    "dbt tests fail the run on any unique key violation",
    "PII columns are hashed before they reach the analytics schema",
    "The funnel model counts a user once per day",
    "Airflow tasks need a timeout; the default runs forever",
    "Snapshot tables keep 90 days of history",
    "Dashboards read from views, never from raw tables",
    "Currency in reports is always EUR at the daily rate",
    "The churn model excludes trial accounts",
    "Schema changes need a migration note in the data catalog",
  ],
  infra: [
    "Deploys pause the queue workers for up to 30 seconds",
    "Secrets live in the vault service; never in env files in the repo",
    "The staging database is reset every Sunday at 03:00",
    "Terraform state is locked per workspace",
    "Alerts page on-call only for customer-facing errors",
    "Log retention is 30 days in hot storage",
    "Containers must run as a non-root user",
    "The load balancer health check path is /healthz",
    "DNS changes take up to an hour to reach every region",
    "Backups are tested by a weekly restore job",
    "Cron jobs run in UTC on every host",
    "Preview environments are deleted after 7 days",
    "The CDN purges by tag, not by URL",
    "SSH access goes through the bastion with short-lived certs",
  ],
};

const GENERAL = [
  "Write commit messages in plain English with the ticket id first",
  "Draft comments for the team lead first; post only after approval",
  "Run the full test suite before asking for review",
  "Prefer small pull requests that change one behavior",
  "Ask before running anything that touches production data",
  "Record a decision note when you reject an obvious approach",
];


export function makeDemoVault(root: string, options: { registry?: boolean } = {}): { memories: number; inbox: number; omCalls: number } {
  let seed = 42;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const pick = <T,>(list: T[]): T => list[Math.floor(rand() * list.length)]!;
  const now = Date.now();
  const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
  const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

  rmSync(root, { recursive: true, force: true });
for (const d of ["memories/2026/11", "memories/2026/12", "inbox", "brain", "reference", "projects", ".claude/scripts", ".scripts", "logs"]) {
  mkdirSync(join(root, d), { recursive: true });
}

writeFileSync(join(root, "vault-manifest.json"), JSON.stringify({ template: "obsidian-mind", version: "9.1.0", memory_root: "memories", mcp_inbox: "inbox" }, null, 2));
if (options.registry !== false) writeFileSync(
  join(root, "om-projects.json"),
  JSON.stringify(
    {
      remotes: {
        "github.com/acme/storefront": "storefront",
        "github.com/acme/payments-api": "payments-api",
        "github.com/acme/mobile-app": "mobile-app",
        "github.com/acme/data-pipeline": "data-pipeline",
        "github.com/acme/infra": "infra",
      },
    },
    null,
    2,
  ),
);

// ---- memories ----
interface Mem {
  id: number;
  title: string;
  projects: string[];
  scope: string;
  age: number;
  confidence: string;
  file: string;
  alias: string;
  links: Set<Mem>;
  supersededBy?: Mem;
}
const memories: Mem[] = [];
const add = (title: string, projects: string[], scope: string) =>
  memories.push({ id: 0, title, projects, scope, age: 0, confidence: "inferred", file: "", alias: "", links: new Set() });
for (const [project, lessons] of Object.entries(PROJECTS)) {
  for (const lesson of lessons) {
    add(lesson, [project], "project");
    // A second, related lesson per item gives the clusters more body.
    if (rand() < 0.85) add(`${lesson.split(";")[0]}: how to check it`, [project], "project");
    if (rand() < 0.6) add(`${lesson.split(";")[0]}: what broke when we missed it`, [project], "project");
  }
}
for (const g of GENERAL) add(g, [], "general");
// A few lessons that reach two projects.
add("Order ids are UUIDv7, so they sort by creation time", ["storefront", "payments-api"], "project");
add("Payment events feed the revenue model within 5 minutes", ["payments-api", "data-pipeline"], "project");
add("Mobile and web share the same session service", ["mobile-app", "storefront"], "project");
add("Queue workers restart on deploy; jobs must be safe to retry", ["infra", "payments-api"], "project");

memories.forEach((m, i) => {
  m.id = i;
  m.age = Math.floor(rand() * 45);
  m.confidence = rand() < 0.58 ? "verified" : "inferred";
  m.file = `memories/2026/${m.age < 2 ? "12" : "11"}/${iso(now - m.age * DAY)} ${m.title.slice(0, 50).replace(/[/:]/g, " ")}.md`;
  m.alias = slug(m.title);
});

// Links: mostly inside the project, sometimes across. About a fifth stay without links.
const byProject = new Map<string, Mem[]>();
for (const m of memories) for (const p of m.projects.length ? m.projects : ["_general"]) (byProject.get(p) ?? byProject.set(p, []).get(p)!).push(m);
for (const m of memories) {
  m.links = new Set();
  if (rand() < 0.3) continue;
  const pool = byProject.get(m.projects[0] ?? "_general") ?? [];
  const n = 1 + Math.floor(rand() * 3);
  for (let k = 0; k < n; k++) {
    const other = rand() < 0.12 ? pick(memories) : pick(pool);
    if (other && other !== m) m.links.add(other);
  }
}

// Replaced memories: an older inferred note corrected by a newer verified one.
const superseded: Mem[] = [];
for (const m of memories.filter((x) => x.confidence === "inferred").slice(0, 8)) {
  const newer: Mem = {
    id: memories.length + superseded.length,
    title: `${m.title} (corrected)`,
    projects: m.projects,
    scope: m.scope,
    age: Math.max(0, m.age - 5),
    confidence: "verified",
    file: "",
    alias: "",
    links: new Set([m]),
  };
  newer.alias = slug(newer.title);
  newer.file = `memories/2026/${newer.age < 2 ? "12" : "11"}/${iso(now - newer.age * DAY)} ${newer.title.slice(0, 50).replace(/[/:]/g, " ")}.md`;
  m.supersededBy = newer;
  superseded.push(newer);
}
memories.push(...superseded);

for (const m of memories) {
  const fm = [
    "---",
    `date: ${iso(now - m.age * DAY)}`,
    `description: "${m.title.replace(/"/g, "'")}"`,
    "tags: [memory]",
    "source: mcp-capture",
    `scope: ${m.scope}`,
    `projects: [${m.projects.map((p) => `"${p}"`).join(", ")}]`,
    `aliases: ["${m.alias}"]`,
    `confidence: ${m.confidence}`,
    m.confidence === "verified" ? `verification: "Checked against the code and a test run."` : null,
    m.supersededBy ? `superseded_by: "[[${m.supersededBy.title}]]"` : null,
    "---",
  ]
    .filter(Boolean)
    .join("\n");
  const related = [...m.links].map((o) => `[[${o.alias}]]`).join(", ");
  const body = [
    `# ${m.title}`,
    "",
    `${m.title}. This note is demo content for the Acme sample vault.`,
    "",
    "**Why:** it cost time once, and the next agent should not learn it again.",
    "",
    related ? `**Related:** ${related}` : "",
  ].join("\n");
  const path = join(root, m.file);
  writeFileSync(path, `${fm}\n\n${body}\n`);
  const t = (now - m.age * DAY - Math.floor(rand() * 8) * 3_600_000) / 1000;
  utimesSync(path, t, t);
}

// ---- inbox work records ----
const WORK = ["Fix", "Add", "Speed up", "Remove", "Document", "Migrate", "Test"];
const THINGS = ["cart badge count", "refund webhook", "push token refresh", "revenue backfill", "staging reset job", "checkout retry", "image cache", "payout batch", "deep link routing", "alert routing"];
for (let i = 0; i < 34; i++) {
  const project = pick(Object.keys(PROJECTS));
  const title = `${pick(WORK)} ${pick(THINGS)} in ${project}`;
  const age = Math.floor(rand() * 30);
  const path = join(root, "inbox", `${iso(now - age * DAY)}-${slug(title)}-${i}.md`);
  writeFileSync(
    path,
    `---\ndate: ${iso(now - age * DAY)}\ndescription: "${title}"\ntags: [project-note]\nsource_repo: ${project}\n---\n\n# ${title}\n\nDemo work record.\n\n## What changed\n\n- One file changed and tests added.\n`,
  );
  const t = (now - age * DAY) / 1000;
  utimesSync(path, t, t);
}

// ---- brain topic notes that link a few memories ----
const verified = memories.filter((m) => m.confidence === "verified");
for (const [name, n] of [["Gotchas", 12], ["Patterns", 8], ["Key Decisions", 6]] as const) {
  const picks = Array.from({ length: n }, () => pick(verified));
  writeFileSync(
    join(root, "brain", `${name}.md`),
    `---\ndate: ${iso(now)}\ndescription: "${name}"\ntags: [brain]\n---\n\n# ${name}\n\n${picks.map((m) => `- [[${m.alias}]]`).join("\n")}\n`,
  );
}

// ---- om audit log: 30 days of agent calls ----
const callers = ["storefront", "payments-api", "mobile-app", "data-pipeline", "infra"];
const weight: Record<string, number> = { storefront: 9, "payments-api": 7, "mobile-app": 5, "data-pipeline": 3, infra: 2 };
const rows: Array<Record<string, string>> = [];
for (let d = 29; d >= 0; d--) {
  for (const c of callers) {
    const n = Math.floor(rand() * weight[c] * (d < 7 ? 1.6 : 1));
    for (let k = 0; k < n; k++) {
      const r = rand();
      const action = r < 0.6 ? "recall" : r < 0.72 ? "search" : r < 0.86 ? "remember" : "record_work";
      rows.push({ action, caller: c, project: c, at: new Date(now - d * DAY - Math.floor(rand() * 9) * 3_600_000).toISOString() });
    }
  }
}
for (let k = 0; k < 4; k++) rows.push({ action: "recall", caller: "scratch-repo", project: "scratch-repo", at: new Date(now - k * 2 * DAY).toISOString() });
rows.push({ tool: "remember", reason: "missing body", action: "refused", caller: "mobile-app", at: new Date(now - 3 * DAY).toISOString() });
rows.sort((a, b) => a.at!.localeCompare(b.at!));
writeFileSync(join(root, ".claude", "om-mcp-audit.jsonl"), rows.map((r) => JSON.stringify(r)).join("\n") + "\n");

// ---- sync script and log ----
writeFileSync(join(root, ".scripts", "sync.sh"), "#!/bin/bash\necho demo sync\n", { mode: 0o755 });
const log: string[] = [];
for (let d = 6; d >= 0; d--) {
  const t = new Date(now - d * DAY);
  t.setHours(18, 0, 5, 0);
  if (t.getTime() > now) continue;
  const stamp = (s: number) => {
    const x = new Date(t.getTime() + s * 1000);
    const off = -x.getTimezoneOffset();
    const sign = off >= 0 ? "+" : "-";
    const pad = (v: number) => String(Math.abs(v)).padStart(2, "0");
    return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}T${pad(x.getHours())}:${pad(x.getMinutes())}:${pad(x.getSeconds())}${sign}${pad(Math.trunc(off / 60))}${pad(off % 60)}`;
  };
  const files = 8 + Math.floor(rand() * 30);
  const sha = Math.floor(rand() * 0xfffffff).toString(16).padStart(7, "0");
  log.push(`${stamp(0)} claude memory sync: imported=${Math.floor(rand() * 6)} updated=${Math.floor(rand() * 4)} problems=0`);
  log.push(`${stamp(4)} committed ${files} files`);
  log.push(`${stamp(8)} pushed ${sha} to origin/main`);
}
writeFileSync(join(root, "logs", "sync.log"), log.join("\n") + "\n");

// ---- git, so the sync strip has a backup state ----
const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { stdio: "ignore" });
git("init", "-q", "-b", "main");
git("add", "-A");
git("-c", "user.name=Acme Bot", "-c", "user.email=bot@example.com", "commit", "-q", "-m", "Demo vault snapshot");
git("remote", "add", "origin", "https://github.com/acme/agent-memory.git");

return { memories: memories.length, inbox: 34, omCalls: rows.length };
}
