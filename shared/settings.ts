import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";
import { SINGLE_DEVICE, SyncDevices } from "./devices";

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
        /**
         * "plugin": the plugin writes and owns the sync script and its launchd job or crontab block.
         * "external": a launchd job and script the user already has, wherever the script lives.
         */
        mode: z.enum(["external", "plugin"]).default("external"),
        /** External mode: launchd job label that runs the sync script. Empty: detect. */
        launchdLabel: z.string().default(""),
        /** External mode: the user's sync script, absolute or relative to the vault. Empty: the script the job runs. */
        scriptPath: z.string().default(""),
        /** External mode: log file the job writes. Empty: read from the job. */
        logPath: z.string().default(""),
        /** JSON manifest written by the native-memory import step. Optional. */
        importManifestPath: z.string().default(""),
        /** Plugin mode: where to push. The token comes from `gh auth token --user <account>` at run time. */
        github: z
          .object({ account: z.string().default(""), repo: z.string().default(""), branch: z.string().default("") })
          .default({ account: "", repo: "", branch: "" }),
        /** Plugin mode: which steps the script runs. Steps the vault cannot run are skipped. */
        steps: z
          .object({ importClaude: z.boolean().default(true), refreshIndex: z.boolean().default(true), push: z.boolean().default(true) })
          .default({ importClaude: true, refreshIndex: true, push: true }),
        /** Plugin mode: what this device does when more than one device writes the vault. */
        devices: SyncDevices.default(SINGLE_DEVICE),
        /** Plugin mode: a module for "node --import" when the sync runs "qmd embed", for example a CPU cap. Optional. */
        embedPreload: z.string().default(""),
      })
      .default({
        mode: "external",
        launchdLabel: "",
        scriptPath: "",
        logPath: "",
        importManifestPath: "",
        github: { account: "", repo: "", branch: "" },
        steps: { importClaude: true, refreshIndex: true, push: true },
        devices: SINGLE_DEVICE,
        embedPreload: "",
      }),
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
