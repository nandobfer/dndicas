import { Checkbox } from "@/core/ui/checkbox"
import { Select, SelectTrigger, SelectContent, SelectItem, SelectValue } from "@/core/ui/select"

export interface NpcControl {
    /** Nulo: o mestre. */
    memberId: string | null
    permissions: { read: boolean; edit: boolean; move: boolean }
}
const LABELS = { read: "Permitir visualizar a ficha", edit: "Permitir editar a ficha", move: "Permitir mover o token" }

/** Quem controla uma ficha de NPC e o que pode fazer com ela. */
export function ControlFields({ players, value: { memberId, permissions }, onChange }: { players: readonly { id: string; name: string }[]; value: NpcControl; onChange: (value: NpcControl) => void }) {
    return (
        <>
            <Select value={memberId ?? "master"} onValueChange={(next) => onChange({ memberId: next === "master" ? null : next, permissions })}>
                <SelectTrigger aria-label="Responsável">
                    <SelectValue />
                </SelectTrigger>
                <SelectContent>
                    <SelectItem value="master">Mestre</SelectItem>
                    {players.map((player) => (
                        <SelectItem key={player.id} value={player.id}>
                            {player.name}
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>
            {memberId &&
                (Object.keys(LABELS) as (keyof typeof LABELS)[]).map((key) => (
                    <label className="flex items-center gap-2" key={key}>
                        <Checkbox
                            checked={permissions[key]}
                            disabled={key === "edit" && !permissions.read}
                            onCheckedChange={(v) => onChange({ memberId, permissions: { ...permissions, [key]: v === true, ...(key === "read" && !v ? { edit: false } : {}) } })}
                        />
                        {LABELS[key]}
                    </label>
                ))}
        </>
    )
}
