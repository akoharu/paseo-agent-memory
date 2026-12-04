// Build the fictional "Acme" vault for demos and screenshots.
// Usage: npx tsx scripts/make-demo-vault.ts /tmp/acme-vault [--stock]
// --stock leaves out om-projects.json, like a vault on stock obsidian-mind.
import { makeDemoVault } from "../server/demo-vault";

const root = process.argv[2];
if (!root) {
  console.error("Usage: npx tsx scripts/make-demo-vault.ts <folder> [--stock]");
  process.exit(1);
}
const r = makeDemoVault(root, { registry: !process.argv.includes("--stock") });
console.log(`Demo vault: ${root}\n  ${r.memories} memories, ${r.inbox} inbox records, ${r.omCalls} om calls`);
