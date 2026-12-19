import { useEffect, useState } from "react"
import { ChevronDown, Dices, History } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { GlassSelector } from "@/components/ui/glass-selector"
import { DICE_TYPES, type DiceRollMode } from "@/features/dice-roller/types"
import { signedNumber } from "@/features/dice-roller/dice-breakdown"
import { MAX_DICE, singleD20 } from "../../dice/composition"
import type { TableDice } from "../../hooks/useCampaignDice"
import { Die, TableDiceStandby } from "./TableDiceStandby"
import { TableDiceModifiers } from "./TableDiceModifiers"
import { TableDiceHistory } from "./TableDiceHistory"

export function TableDiceBar({ d }: { d: TableDice }) {
    const [fold, toggle] = useState(false),
        [history, open] = useState(false),
        [mods, show] = useState(false)
    const { draft, terms, modifierParts } = d
    const sum = modifierParts.reduce((s, p) => s + p.value, 0)
    useEffect(() => {
        if (!terms.length) show(false)
    }, [terms.length])
    return (
        <>
            {!fold && <TableDiceStandby d={d} />}
            <div className="absolute inset-x-0 bottom-8 z-10 flex max-h-[55%] justify-center pl-16 pr-3 text-white sm:px-16">
                <div className="pointer-events-auto max-w-full overflow-y-auto overscroll-contain rounded-2xl border border-white/20 bg-slate-950/80 p-1.5 shadow-xl backdrop-blur-xl">
                    {fold ? (
                        <Button size="sm" onClick={() => toggle(false)}>
                            <Dices />
                            Dados
                        </Button>
                    ) : (
                        <>
                            {mods && !!terms.length && <TableDiceModifiers d={d} />}
                            {!mods && !!modifierParts.length && (
                                <p className="max-w-96 break-words px-2 text-xs text-slate-200">
                                    {modifierParts
                                        .map((p) => `${p.label} ${Number.isFinite(p.value) ? signedNumber(p.value) : "?"}`)
                                        .join(" · ")}
                                </p>
                            )}
                            {singleD20(terms) && (
                                <GlassSelector<DiceRollMode>
                                    size="sm"
                                    fullWidth
                                    layoutId="table-dice-mode"
                                    value={draft.mode}
                                    onChange={(v) => d.edit({ ...draft, mode: Array.isArray(v) ? v[0] : v })}
                                    options={[
                                        { value: "normal", label: "Normal" },
                                        { value: "advantage", label: "Vantagem" },
                                        { value: "disadvantage", label: "Desvantagem" },
                                    ]}
                                />
                            )}
                            {!!terms.length && (
                                <div className="flex flex-wrap items-center justify-center gap-1 py-1 text-sm">
                                    <span className="max-w-60 break-words px-1 font-mono">
                                        {terms.map((t) => `${t.quantity}${t.dice}`).join(" + ")}{" "}
                                        {modifierParts.map((p) => (Number.isFinite(p.value) ? signedNumber(p.value) : "?")).join(" ")}
                                    </span>
                                    <Button size="sm" variant="ghost" aria-expanded={mods} onClick={() => show(!mods)}>
                                        ± Mod. {Number.isFinite(sum) ? signedNumber(sum) : "?"}
                                    </Button>
                                    <Button
                                        size="sm"
                                        variant="ghost"
                                        onClick={() => {
                                            d.clear()
                                            show(false)
                                        }}
                                    >
                                        Limpar
                                    </Button>
                                    <Button size="sm" disabled={!d.enabled} onClick={d.launch}>
                                        Jogar
                                    </Button>
                                </div>
                            )}
                            <div className="flex items-center overflow-x-auto">
                                {DICE_TYPES.map((die) => (
                                    <button
                                        key={die}
                                        aria-label={`Adicionar ${die}`}
                                        disabled={draft.dice.length >= MAX_DICE}
                                        className="grid min-w-9 flex-1 place-items-center rounded-xl px-1 py-0.5 text-xs font-semibold hover:bg-white/15 disabled:opacity-50 sm:min-w-12"
                                        onClick={() => d.changeDice([...draft.dice, die])}
                                    >
                                        <span className="size-7 sm:size-9">
                                            <Die die={die} color={d.color} />
                                        </span>
                                        {die}
                                    </button>
                                ))}
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    title="Histórico"
                                    aria-label="Histórico de dados"
                                    onClick={() => open(!history)}
                                >
                                    <History />
                                </Button>
                                <Button variant="ghost" size="sm" aria-label="Recolher dados" onClick={() => toggle(true)}>
                                    <ChevronDown />
                                </Button>
                            </div>
                        </>
                    )}
                    {(d.pending || d.error) && (
                        <div role="status" className="max-w-80 px-2 text-xs text-amber-200">
                            {d.error || "Aguardando confirmação da rolagem…"}
                            {d.pending && d.error && (
                                <Button size="sm" onClick={d.retry}>
                                    Tentar novamente
                                </Button>
                            )}
                        </div>
                    )}
                </div>
            </div>
            {history && <TableDiceHistory d={d} close={() => open(false)} />}
        </>
    )
}
