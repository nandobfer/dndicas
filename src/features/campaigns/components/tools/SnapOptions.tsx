import { Magnet } from "lucide-react"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { useTableLayout } from "../../hooks/useTableLayout"
import type { Snap } from "../../tools/snapping"
import { WindowSection } from "../window"

export type SnapProps = { value: Snap; change: (mode: Snap) => void; enabled: boolean }
export function SnapOptions({ value, change, enabled }: SnapProps) {
    const { touch } = useTableLayout()
    return (
        <WindowSection title="Encaixe" Icon={Magnet}>
            <OptionTabs<Snap>
                aria-label="Encaixe"
                value={enabled ? value : "free"}
                disabled={!enabled}
                options={[
                    { value: "center", label: "Centro" },
                    { value: "edges", label: "Arestas" },
                    { value: "free", label: "Livre" },
                ]}
                onChange={change}
            />
            <p className="text-xs text-muted-foreground">
                {enabled ? `${touch ? "Livre na faixa de modo suspende" : "Segure Shift para suspender"} o encaixe.` : "A cena está sem grade: o traço é livre."}
            </p>
        </WindowSection>
    )
}
