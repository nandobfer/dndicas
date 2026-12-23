import { CloudFog } from "lucide-react"
import type { Ambient } from "../../vision/schema"
import { SwitchRow, WindowSection } from "../window"

export function ExplorationSettings({ value, set }: { value: Ambient; set: (v: Partial<Ambient>) => void }) {
    return (
        <WindowSection title="Névoa de guerra" Icon={CloudFog}>
            <SwitchRow
                label="Névoa manual"
                hint="Permite revelar e ocultar partes do cenário manualmente."
                value={!!value.manualFog}
                set={(manualFog) => set({ manualFog })}
            />
            <SwitchRow
                label="Exploração persistente"
                hint="Os jogadores se lembram das áreas que já enxergaram."
                value={!!value.persistent}
                set={(persistent) => set({ persistent })}
            />
        </WindowSection>
    )
}
