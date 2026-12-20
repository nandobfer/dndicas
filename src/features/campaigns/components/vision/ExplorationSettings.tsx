import type { Ambient } from "../../vision/schema"
import { Toggle } from "./TokenLightSettings"
export function ExplorationSettings({ value, set }: { value: Ambient; set: (v: Ambient) => void }) {
    return (
        <fieldset className="space-y-2 border-t pt-2">
            <legend className="font-medium">Névoa de guerra</legend>
            <Toggle label="Névoa manual" value={!!value.manualFog} set={(manualFog) => set({ ...value, manualFog })} />
            <p className="text-xs text-muted-foreground">Permite revelar e ocultar partes do cenário manualmente.</p>
            <Toggle label="Exploração persistente" value={!!value.persistent} set={(persistent) => set({ ...value, persistent })} />
            <p className="text-xs text-muted-foreground">Os jogadores se lembram das áreas que já enxergaram.</p>
        </fieldset>
    )
}
