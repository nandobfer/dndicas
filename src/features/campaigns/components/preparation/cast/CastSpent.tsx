"use client"

import type { CastMemberDto, CastSpentDto } from "../../../cast/dto"
import { spentByStage } from "../../../cast/view"
import { costText, plural } from "../materials/materials-ui"
import { Part } from "./cast-ui"

const STAGES: Record<CastSpentDto["stage"], string> = { sheet: "Ficha", image: "Imagem" }
/** O que foi registrado e, à parte, o que saiu e ninguém sabe quanto custou. */
const text = ({ usd, unknown }: Pick<CastSpentDto, "usd" | "unknown">) => [usd !== null && costText(usd), unknown > 0 && `${plural(unknown, ["pedido sem custo registrado", "pedidos sem custo registrado"])}, que pode ter sido cobrado`].filter(Boolean).join(" · ")

/** Consumo realizado do participante, por etapa. O que foi reaproveitado não é cobrado e não aparece. */
export function CastSpent({ spent }: Pick<CastMemberDto, "spent">) {
    if (spent === null) return <p className="text-xs text-amber-200">Não foi possível ler o consumo deste participante agora.</p>
    if (!spent.length) return null
    return (
        <Part title="Consumo">
            <ul aria-label="Consumo por etapa" className="space-y-1.5 text-xs text-white/70">
                {spentByStage(spent).map(({ stage, tries, ...total }) => (
                    <li key={stage}>
                        {STAGES[stage]}: {text(total)}
                        {tries.length > 1 && (
                            <ol aria-label={`${STAGES[stage]}, por tentativa`} className="space-y-0.5 pl-4 text-white/55">
                                {tries.map((row, i) => (
                                    <li key={row.attempt}>
                                        {i + 1}ª tentativa: {text(row)}
                                    </li>
                                ))}
                            </ol>
                        )}
                    </li>
                ))}
            </ul>
        </Part>
    )
}
