import { GlassSelector } from "@/components/ui/glass-selector"
import { useTableLayout } from "../../hooks/useTableLayout"
import type { Snap } from "../../tools/snapping"
export type SnapProps = { value: Snap; change: (mode: Snap) => void; enabled: boolean }
export function SnapOptions({ value, change, enabled }: SnapProps) {
    const { touch } = useTableLayout()
    return (
        <div className="space-y-1">
            <span>{enabled ? `Encaixe · ${touch ? "Livre na faixa" : "Shift"} para suspender` : "Sem grade · Livre"}</span>
            <GlassSelector<Snap>
                value={enabled ? value : "free"}
                disabled={!enabled}
                allowDeselect={false}
                size="sm"
                options={[
                    { value: "center", label: "Centro" },
                    { value: "edges", label: "Arestas" },
                    { value: "free", label: "Livre" },
                ]}
                onChange={(v) => {
                    if (!Array.isArray(v) && v) change(v)
                }}
            />
        </div>
    )
}
