import { useState } from "react"
import { Button } from "@/components/ui/opex/button"
import { conditions, type ActorView, type Change } from "../../combat/schema"

export function Summary({ row }: { row: ActorView }) {
    return (
        <div className="flex flex-wrap gap-2 text-xs text-slate-200">
            {row.band && <span>{row.band}</span>}
            {!!row.hp?.temp && <span className="text-cyan-300">+{row.hp.temp} temporários</span>}
            {row.conditions.map((k) => (
                <span className="rounded bg-amber-400/15 px-1 text-amber-200" key={k}>
                    {conditions[k]}
                </span>
            ))}
            {row.focus && <span className="text-violet-300">◈ Concentração{row.spell ? ` · ${row.spell}` : ""}</span>}
        </div>
    )
}
export function CombatantStateEditor({ row, apply, expanded }: { row: ActorView; apply: (c: Change) => void; expanded?: boolean }) {
    const [amount, set] = useState(""),
        [spell, write] = useState("")
    const n = Number(amount),
        enabled = !!amount && Number.isSafeInteger(n) && n >= 0
    return (
        <details open={expanded} className="rounded-xl border border-white/10 bg-black/20 p-3 text-sm">
            <summary className="cursor-pointer">Ajustar PV · Condições e concentração</summary>
            <div className="my-3 flex flex-wrap items-center gap-2">
                <input
                    aria-label="Quantidade de PV"
                    type="number"
                    min={0}
                    className="w-20 rounded bg-white/10 p-2"
                    value={amount}
                    onChange={(e) => set(e.target.value)}
                />
                {(["damage", "heal", "hpCurrent", "hpMax", "hpTemp"] as const).map((key, i) => (
                    <Button
                        key={key}
                        size="sm"
                        variant="secondary"
                        disabled={!enabled || (!row.hp && i < 2) || (key === "hpMax" && !n)}
                        onClick={() =>
                            apply(key === "damage" || key === "heal" ? { action: key, amount: n } : { action: "set", fields: { [key]: n } })
                        }
                    >
                        {["Dano", "Cura", "Definir atuais", "Definir máximo", "Temporários"][i]}
                    </Button>
                ))}
            </div>
            <div className="flex flex-wrap gap-1">
                {(Object.keys(conditions) as (keyof typeof conditions)[]).map((name) => {
                    const active = row.conditions.includes(name)
                    return (
                        <Button
                            key={name}
                            size="sm"
                            variant={active ? "default" : "ghost"}
                            aria-pressed={active}
                            onClick={() => apply({ action: "condition", name, enabled: !active })}
                        >
                            {conditions[name]}
                        </Button>
                    )
                })}
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
                <input
                    className="rounded bg-white/10 p-2"
                    value={spell}
                    maxLength={100}
                    placeholder="Magia ou efeito (opcional)"
                    aria-label="Magia ou efeito"
                    onChange={(e) => write(e.target.value)}
                />
                <Button size="sm" onClick={() => apply({ action: "focus", spell })}>
                    {row.focus ? "Substituir" : "Iniciar concentração"}
                </Button>
                {row.focus && (
                    <Button size="sm" variant="ghost" onClick={() => apply({ action: "focus", spell: null })}>
                        Encerrar concentração
                    </Button>
                )}
            </div>
        </details>
    )
}
