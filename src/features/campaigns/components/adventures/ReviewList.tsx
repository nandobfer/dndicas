"use client"

import { useId, useState } from "react"
import { Button } from "@/components/ui/opex/button"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { TEXT_AREA_LABELS, TEXT_USE_LABELS, TEXT_USES, type TextUse } from "../../adventures/constants"
import type { CopyTextDto } from "../../adventures/types"
import { CheckboxField } from "../CheckboxField"

const PAGE = 10

/** Textos que falam do primeiro grupo (DND-179). O mestre decide um a um e confirma que conferiu. */
export function ReviewList({
    texts,
    more,
    uses,
    onUse,
    reviewed,
    onReviewed,
}: {
    texts: readonly CopyTextDto[]
    /** Quantos não couberam na lista. */
    more: number
    uses: ReadonlyMap<string, TextUse>
    onUse: (keys: readonly string[], use: TextUse) => void
    reviewed: boolean
    onReviewed: (reviewed: boolean) => void
}) {
    const [shown, show] = useState(PAGE)
    const id = useId()
    return (
        <section aria-labelledby={id} className="space-y-3 rounded-xl border border-amber-400/25 bg-amber-500/[0.06] p-3">
            <div className="space-y-1">
                <h4 id={id} className="text-sm font-semibold text-white">
                    Textos para revisar <span className="font-normal tabular-nums text-white/50">({texts.length})</span>
                </h4>
                <p className="text-xs text-white/70">Mudaram com o jogo ou citam personagens do primeiro grupo.{texts.some((row) => row.reason === "unknown") && " Outros vieram de uma cópia antiga e não dá para saber se mudaram: confira-os também."} Esta busca não garante achar tudo: a campanha nova chega só para você, e dá para ajustar os textos antes de mostrá-los.</p>
            </div>
            {texts.length > 1 && (
                <div role="group" aria-label="Decidir todos de uma vez" className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs text-white/60">Todos:</span>
                    {(["keep", "omit"] as const).map((use) => (
                        <Button key={use} type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => onUse(texts.map((row) => row.key), use)}>
                            {TEXT_USE_LABELS[use]}
                        </Button>
                    ))}
                </div>
            )}
            <ul className="space-y-2">
                {texts.slice(0, shown).map((row) => (
                    <TextRow key={row.key} text={row} use={uses.get(row.key) ?? "keep"} onUse={(use) => onUse([row.key], use)} />
                ))}
            </ul>
            {texts.length > shown && (
                <Button type="button" size="sm" variant="ghost" onClick={() => show(shown + PAGE)}>
                    Mostrar mais {Math.min(PAGE, texts.length - shown)}
                </Button>
            )}
            {more > 0 && <p className="text-xs text-amber-100">{more === 1 ? "Outro texto não coube nesta lista: a cópia para e o mostra antes de criar a campanha." : `Outros ${more.toLocaleString("pt-BR")} textos não couberam nesta lista: a cópia para e os mostra antes de criar a campanha.`}</p>}
            <CheckboxField className="items-start text-white" checked={reviewed} onChange={onReviewed}>
                Conferi os textos e decidi o que vai para o outro grupo.
            </CheckboxField>
        </section>
    )
}

function TextRow({ text, use, onUse }: { text: CopyTextDto; use: TextUse; onUse: (use: TextUse) => void }) {
    const id = useId()
    const { area, title, field, reason, name, excerpt, before } = text
    const options = TEXT_USES.flatMap((value) => (value === "before" && before === null ? [] : [{ value, label: TEXT_USE_LABELS[value] }]))
    return (
        <li className="space-y-2 rounded-lg border border-white/10 bg-black/20 p-3 text-sm">
            <p id={id} className="break-words font-medium text-white">
                {title || TEXT_AREA_LABELS[area]}
                <span className="font-normal text-white/60">{` · ${TEXT_AREA_LABELS[area]}, ${field.toLowerCase()}`}</span>
            </p>
            <p className="text-xs text-amber-100">{reason === "unknown" ? "Não dá para saber se mudou com o primeiro grupo" : reason === "play" ? "Mudou depois que o jogo começou" : name ? `Cita ${name}` : "Cita um personagem do primeiro grupo"}</p>
            <blockquote className="whitespace-pre-line break-words border-l-2 border-white/20 pl-2 text-white/85">{excerpt}</blockquote>
            {before !== null && (
                <p className="break-words text-xs text-white/60">
                    <strong className="font-semibold text-white/80">Antes do jogo:</strong> {before || "em branco"}
                </p>
            )}
            <OptionTabs aria-labelledby={id} className="flex-wrap" size="xs" options={options} value={use} onChange={onUse} />
        </li>
    )
}
