import { useId } from "react"
import { Eye, EyeOff, Lock } from "lucide-react"
import { GlassSelector } from "@/components/ui/glass-selector"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import type { Entry, Visibility } from "../../dice/schema"
import { destinationColors } from "../../dice/destination"
import type { TableDice } from "../../hooks/useCampaignDice"

const icons = { public: Eye, private: Lock, secret: EyeOff }
export function visibilityOption(value: Visibility, label: string) {
    const Icon = icons[value]
    return {
        value,
        activeColor: { public: "bg-white/15", private: "bg-sky-600", secret: "bg-violet-600" }[value],
        label: (
            <span className="inline-flex items-center gap-1 py-0.5 text-xs">
                <Icon className="size-3.5" aria-hidden />
                {label}
            </span>
        ),
    }
}

/** Escolha de quem vê as próximas rolagens. Vale para a barra e para as fichas até a pessoa trocar. */
export function RollDestination({ d }: { d: Pick<TableDice, "to" | "setTo" | "master" | "players"> }) {
    const { to, setTo, master, players } = d
    return (
        <div role="group" aria-label="Quem vê a rolagem" className="grid min-w-0 gap-1">
            <GlassSelector<Visibility>
                size="sm"
                fullWidth
                layoutId={useId()}
                value={to.visibility}
                onChange={(v) => setTo({ ...to, visibility: v as Visibility })}
                options={
                    master
                        ? [visibilityOption("public", "Pública"), visibilityOption("private", "Privada"), visibilityOption("secret", "Secreta")]
                        : [visibilityOption("public", "Pública"), visibilityOption("private", "Só o mestre")]
                }
            />
            {master && to.visibility === "private" && (
                <Select value={players.some((m) => m.id === to.member) ? to.member : ""} onValueChange={(member) => setTo({ ...to, member })}>
                    <SelectTrigger aria-label="Jogador que recebe a rolagem" className="h-8">
                        <SelectValue placeholder={players.length ? "Escolha o jogador" : "Nenhum jogador na campanha"} />
                    </SelectTrigger>
                    <SelectContent>
                        {players.map((m) => (
                            <SelectItem key={m.id} value={m.id}>
                                {m.name}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            )}
        </div>
    )
}

export function SecrecyBadge({ entry, label }: { entry: Pick<Entry, "visibility">; label?: string }) {
    if (!entry.visibility || !label) return null
    const Icon = icons[entry.visibility]
    return (
        <span
            className={`inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${destinationColors[entry.visibility].badge}`}
        >
            <Icon className="size-3 shrink-0" aria-hidden />
            <span className="truncate">{label}</span>
        </span>
    )
}
