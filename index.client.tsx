import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { host } from "./client/host";
import { GraphScreen } from "./client/graph-screen";
import { MainScreen } from "./client/main-screen";
import { GeneralSettings, ProjectSettings } from "./client/settings-screen";
import { SyncSettings } from "./client/sync-settings";

function MemoryItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  return <SidebarRow icon="BrainCircuit" active={currentScreen?.screenId === "memory"} onPress={() => openScreen({ screenId: "memory" })} />;
}

export default function contribute(client: PluginClientContext) {
  host.openSettings = (id) => client.openSettings(id ?? "general");
  host.openScreen = (screenId, params) => client.openScreen({ screenId, params });

  const removers = [
    client.addScreen({ id: "memory", title: "Agent memory", Component: MainScreen }),
    client.addScreen({ id: "graph", title: "Memory graph", Component: GraphScreen }),
    client.addSidebarHeaderItem({ id: "memory", title: "Agent memory", Component: MemoryItem }),
    client.addSettingsScreen({ id: "general", title: "General", icon: "Settings", Component: GeneralSettings }),
    client.addSettingsScreen({ id: "sync", title: "Sync", icon: "CalendarClock", Component: SyncSettings }),
    client.addSettingsScreen({ id: "projects", title: "Projects", icon: "FolderGit2", Component: ProjectSettings }),
    client.addCommandCenterItem({
      id: "open-memory",
      title: "Open agent memory",
      icon: "BrainCircuit",
      context: "global",
      onSelect({ openScreen }) {
        openScreen({ screenId: "memory" });
      },
    }),
    client.addCommandCenterItem({
      id: "open-memory-graph",
      title: "Open memory graph",
      icon: "Waypoints",
      context: "global",
      onSelect({ openScreen }) {
        openScreen({ screenId: "graph" });
      },
    }),
    client.addCommandCenterItem({
      id: "memory-sync-settings",
      title: "Agent memory: sync schedule",
      icon: "CalendarClock",
      context: "global",
      onSelect({ openSettings }) {
        openSettings("sync");
      },
    }),
  ];

  return () => {
    host.openSettings = () => {};
    for (const remove of removers) remove();
  };
}
