import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

/**
 * Host settings. Every machine-specific value (vault path, launchd label, script path)
 * lives here and never in source, so the plugin stays safe to publish.
 * Empty strings mean "detect automatically".
 */
export const memorySettings = defineSettings({
  id: "memory",
  scope: "host",
  version: 1,
  schema: z.object({
    /** Absolute path or "~/..." path to the obsidian-mind vault. Empty: detect. */
    vaultPath: z.string().default(""),
    /** Node binary used to run the vault's own scripts (om needs Node 24+). Empty: detect. */
    nodePath: z.string().default(""),
    sync: z
      .object({
        /** launchd job label that runs the sync script. */
        launchdLabel: z.string().default(""),
        /** Sync script, relative to the vault or absolute. */
        scriptPath: z.string().default(".scripts/eod-push.sh"),
        /** Log file the job writes. Empty: ~/Library/Logs/<label>.log */
        logPath: z.string().default(""),
        /** JSON manifest written by the native-memory import step. Optional. */
        importManifestPath: z.string().default(""),
      })
      .default({ launchdLabel: "", scriptPath: ".scripts/eod-push.sh", logPath: "", importManifestPath: "" }),
    /** Last agent choice for maintenance agents: "provider" or "provider/model". */
    agentProvider: z.string().default("claude"),
    /** Last mode (permission) id picked for maintenance agents. Empty: the provider default. */
    agentModeId: z.string().default(""),
    /** Last thinking option id picked for maintenance agents. Empty: the model default. */
    agentThinkingId: z.string().default(""),
  }),
});

export type MemorySettings = z.infer<typeof memorySettings.schema>;

/** Per-device view state: when the user last looked, for the "new since last look" rings. */
export const viewSettings = defineSettings({
  id: "view",
  scope: "device",
  version: 1,
  schema: z.object({
    lastSeenAt: z.number().default(0),
    /** Health check counts at the last look, to show which problems grew. */
    counts: z.record(z.string(), z.number()).default({}),
  }),
});
