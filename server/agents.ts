import type { AgentTask } from "../shared/contracts";
import { flagsFor, type VaultIndex } from "./vault";

/** Where an agent run puts its proposed memories and its scratch files. Both live outside the vault. */
export interface AgentOutput {
  proposalsPath: string;
  scratchDir: string;
}

const rules = (memoryRoot: string, out: AgentOutput) =>
  [
    "Rules for this vault:",
    `- Never edit or delete files under ${memoryRoot}/.`,
    "- om refuses `remember` from a session inside the vault, so never use it here. Propose memories instead:",
    `  append one JSON object per line to ${out.proposalsPath}`,
    '  Fields: "title" (the lesson stated as a claim), "body" (the full lesson for someone with none of your context: what is true, why, and what to do),',
    '  "confidence" ("verified" | "inferred" | "unverified"), "verification" (how you checked, required for verified),',
    '  "scope" ("project" | "platform" | "general"), "projects" (list of project ids for scope project), "platforms" (list, for scope platform),',
    '  "supersedes" (exact titles of memories this corrects), "links" (titles of related notes),',
    '  "generality" (for scope general: why it helps any project; a tool, language or dependency lesson is "platform" instead).',
    "  Example line:",
    '  {"title":"RouterOS /rest/log returns oldest entries first","body":"...","confidence":"verified","verification":"Read 200 entries on the test router.","scope":"platform","platforms":["routeros"]}',
    "  The user reviews these in Agent memory and saves the ones they accept through om.",
    "- Before you propose, search with om `search` or grep the vault, so you do not propose a duplicate.",
    `- Do not create scratch files in the vault. Put working files in ${out.scratchDir}.`,
    "- Never commit or push. The user's sync job does that.",
    "- Use plain, short English in every note you write.",
    "- End with a short report: what you changed, how many memories you proposed, what you left, and why.",
  ].join("\n");

function list(index: VaultIndex, ids: string[], max: number): string {
  const lines = ids.slice(0, max).map((id) => `- ${index.byId.get(id)?.title ?? id} (${id})`);
  if (ids.length > max) lines.push(`- ... and ${ids.length - max} more. Do these first; the user can run this again.`);
  return lines.join("\n");
}

function withFlag(index: VaultIndex, flag: string): string[] {
  return index.notes
    .filter((n) => flagsFor(index, n).includes(flag as never))
    .sort((a, b) => b.modifiedAt - a.modifiedAt)
    .map((n) => n.id);
}

export function agentPrompt(
  task: AgentTask,
  index: VaultIndex,
  registeredProjects: string[],
  noteId?: string,
  correction?: string,
  out: AgentOutput = { proposalsPath: "<proposals file>", scratchDir: "<scratch folder>" },
): { title: string; prompt: string } {
  switch (task) {
    case "process-inbox": {
      const ids = withFlag(index, "inbox");
      return {
        title: "Memory: file the inbox",
        prompt: [
          `File the work records in ${index.layout.inbox}/ of this obsidian-mind vault.`,
          "",
          `Why they are there: om \`record_work\` writes to projects/<project>/notes/ only when that folder exists. When it does not, the record falls back to ${index.layout.inbox}/.`,
          `Known project ids: ${registeredProjects.join(", ") || "(none found; use the projects named in the notes)"}.`,
          "",
          `For each note in ${index.layout.inbox}/:`,
          "1. Read `source_repo` in its frontmatter. If it is a known project id, move the note with `git mv` to projects/<id>/notes/ (create the folder). Keep the file name.",
          `2. If \`source_repo\` is missing or unknown, leave the note in ${index.layout.inbox}/ and list it in your report.`,
          "3. If the record holds a durable lesson that would help in another repo and no memory has it yet, propose it (see the rules below).",
          "",
          `Notes in the inbox (${ids.length}):`,
          list(index, ids, 120),
          "",
          rules(index.layout.memoryRoot, out),
        ].join("\n"),
      };
    }
    case "review-inferred": {
      const ids = withFlag(index, "inferred");
      return {
        title: "Memory: check inferred facts",
        prompt: [
          "Check inferred memories in this vault, newest first, at most 15 in this run.",
          "",
          "For each one:",
          "- Check the claim against a source you can read: the repo on this machine, a document, or a command output.",
          "- If it is correct, propose the same lesson with confidence `verified`, a `verification` line that says how you checked, the same `projects`, and `supersedes` set to the old title.",
          "- If it is wrong, propose the corrected lesson the same way, and say in the body what was wrong.",
          "- If you cannot check it, leave it as it is.",
          "",
          `Inferred memories (${ids.length}):`,
          list(index, ids, 40),
          "",
          rules(index.layout.memoryRoot, out),
        ].join("\n"),
      };
    }
    case "link-orphans": {
      const ids = withFlag(index, "orphan");
      return {
        title: "Memory: connect notes with no links",
        prompt: [
          "These memories link to no other note, so they float alone in the graph.",
          "Connect them by promotion, which is additive: add a short line with a [[wikilink]] to each memory in the right brain/ topic note (brain/Gotchas.md, brain/Patterns.md, brain/Key Decisions.md), grouped by project. Copy, never move.",
          "Only promote memories that are still true and useful. Skip status notes.",
          "If two memories say the same thing, list them in the report; do not merge them.",
          "",
          `Memories with no links (${ids.length}):`,
          list(index, ids, 60),
          "",
          rules(index.layout.memoryRoot, out),
        ].join("\n"),
      };
    }
    case "set-projects": {
      const ids = withFlag(index, "no-project");
      return {
        title: "Memory: set missing projects",
        prompt: [
          "These memories are scoped to a project but name no project, so no agent can recall them.",
          `Known project ids: ${registeredProjects.join(", ")}.`,
          "For each one, decide the right project from its content and `origin`. Then propose the same lesson with the right `projects` (or scope `general` / `platform` if it reaches further), and `supersedes` set to the old title.",
          "",
          `Memories with no project (${ids.length}):`,
          list(index, ids, 40),
          "",
          rules(index.layout.memoryRoot, out),
        ].join("\n"),
      };
    }
    case "correct-note": {
      const n = noteId ? index.byId.get(noteId) : undefined;
      if (!n) throw new Error("Pick a note to correct.");
      if (!correction?.trim()) throw new Error("Write the corrected fact first.");
      return {
        title: `Memory: correct "${n.title.slice(0, 40)}"`,
        prompt: [
          `/om-correct "${correction.trim().replace(/"/g, "'")}"`,
          "",
          `The note that holds the old fact: ${n.title} (${n.id}).`,
          `If the old fact is a memory under ${index.layout.memoryRoot}/, do not edit it: propose the corrected memory with \`supersedes\` set to its exact title.`,
          "",
          rules(index.layout.memoryRoot, out),
        ].join("\n"),
      };
    }
    case "vault-audit":
      return { title: "Memory: vault audit", prompt: ["/om-vault-audit", "", rules(index.layout.memoryRoot, out)].join("\n") };
  }
}
