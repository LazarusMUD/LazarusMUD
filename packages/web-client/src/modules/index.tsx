import type { ComponentType } from "react";
import { DebugPanel } from "../components/DebugPanel.js";
import type { ModuleId } from "../layout/registry.js";
import { CharacterModule, TargetModule } from "./character.js";
import { OnlineModule, PartyModule, SessionModule } from "./social.js";
import { ExitsModule, GroundModule, HereModule, MapModule } from "./room.js";
import { ActionsModule, CompassModule, PackModule, PadModule } from "./controls.js";
import type { ModuleProps } from "./types.js";

function DebugModule({ tap }: ModuleProps) {
  return <DebugPanel lines={tap.lines} onClear={tap.clear} />;
}

/** Each registry id's component (client-ui-spec §4.2). */
export const MODULE_COMPONENTS: Readonly<Record<ModuleId, ComponentType<ModuleProps>>> = {
  character: CharacterModule,
  target: TargetModule,
  party: PartyModule,
  online: OnlineModule,
  session: SessionModule,
  map: MapModule,
  exits: ExitsModule,
  compass: CompassModule,
  here: HereModule,
  ground: GroundModule,
  pad: PadModule,
  actions: ActionsModule,
  pack: PackModule,
  debug: DebugModule,
};
