import { useState } from "react"
import { ChevronDown, Heart, HeartPulse, Sparkles, Swords, Activity } from "lucide-react"
import { conditions, type ActorView, type Change } from "../../combat/schema"
import { CommandButton, TextField, UnitField, WindowSection } from "../window"

export function Summary({ row }: { row: ActorView }) {
    return (
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-200 empty:hidden">
            {row.band && <span>{row.band}</span>}
            {!!row.hp?.temp && <span className="text-cyan-300">+{row.hp.temp} temporários</span>}
            {row.conditions.map((k) => (
                <span className="rounded-md bg-amber-400/15 px-1.5 py-0.5 text-amber-200" key={k}>
                    {conditions[k]}
                </span>
            ))}
            {row.focus && (
                <span className="inline-flex items-center gap-1 text-violet-300">
                    <Sparkles className="size-3.5" aria-hidden /> Concentração{row.spell ? ` · ${row.spell}` : ""}
                </span>
            )}
        </div>
    )
}
const totals = [
    ["hpCurrent", "Definir atuais"],
    ["hpMax", "Definir máximo"],
    ["hpTemp", "Temporários"],
] as const

export function CombatantStateEditor({ row, apply, expanded, busy }: { row: ActorView; apply: (c: Change) => void; expanded?: boolean; busy?: boolean }) {
    const [amount, set] = useState(NaN),
        [spell, write] = useState("")
    const enabled = Number.isSafeInteger(amount) && amount >= 0
    return (
        <details open={expanded} className="group/state @container text-sm">
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3 font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                <Activity className="size-4 text-primary" aria-hidden />
                <span className="mr-auto">Ajustar PV · Condições e concentração</span>
                <ChevronDown className="size-4 transition-transform group-open/state:rotate-180 motion-reduce:transition-none" aria-hidden />
            </summary>
            <div className="mt-3 space-y-3">
                <WindowSection title="Pontos de vida" Icon={Heart}>
                    <div className="grid gap-2 @md:grid-cols-[9rem_1fr_1fr] @md:items-end">
                        <UnitField
                            label="Quantidade de PV"
                            unit="PV"
                            min={0}
                            step={1}
                            value={amount}
                            set={set}
                            error={Number.isNaN(amount) || enabled ? undefined : "Use um número inteiro a partir de 0."}
                        />
                        <CommandButton
                            className="h-9"
                            variant="destructive"
                            busy={busy}
                            disabled={!enabled || !row.hp}
                            onClick={() => apply({ action: "damage", amount })}
                        >
                            <Swords aria-hidden /> Dano
                        </CommandButton>
                        <CommandButton
                            className="h-9 bg-emerald-700 text-white hover:bg-emerald-600"
                            busy={busy}
                            disabled={!enabled || !row.hp}
                            onClick={() => apply({ action: "heal", amount })}
                        >
                            <HeartPulse aria-hidden /> Cura
                        </CommandButton>
                    </div>
                    <div className="grid gap-2 @md:grid-cols-3">
                        {totals.map(([key, label]) => (
                            <CommandButton
                                key={key}
                                variant="outline"
                                busy={busy}
                                disabled={!enabled || (key === "hpMax" && !amount)}
                                onClick={() => apply({ action: "set", fields: { [key]: amount } })}
                            >
                                {label}
                            </CommandButton>
                        ))}
                    </div>
                </WindowSection>
                <WindowSection title="Condições" Icon={Activity}>
                    <div role="group" aria-label="Condições" className="flex flex-wrap gap-1.5">
                        {(Object.keys(conditions) as (keyof typeof conditions)[]).map((name) => {
                            const active = row.conditions.includes(name)
                            return (
                                <CommandButton
                                    key={name}
                                    variant={active ? "default" : "outline"}
                                    aria-pressed={active}
                                    busy={busy}
                                    onClick={() => apply({ action: "condition", name, enabled: !active })}
                                >
                                    {conditions[name]}
                                </CommandButton>
                            )
                        })}
                    </div>
                </WindowSection>
                <WindowSection title="Concentração" Icon={Sparkles}>
                    <TextField
                        label="Magia ou efeito"
                        placeholder="Opcional"
                        maxLength={100}
                        value={spell}
                        onChange={(e) => write(e.target.value)}
                    />
                    <div className="flex flex-wrap gap-2">
                        <CommandButton busy={busy} onClick={() => apply({ action: "focus", spell })}>
                            {row.focus ? "Substituir" : "Iniciar concentração"}
                        </CommandButton>
                        {row.focus && (
                            <CommandButton variant="outline" busy={busy} onClick={() => apply({ action: "focus", spell: null })}>
                                Encerrar concentração
                            </CommandButton>
                        )}
                    </div>
                </WindowSection>
            </div>
        </details>
    )
}
