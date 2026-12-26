"use client"
import { CHARACTER_OPTIONS, type CharacterOption } from "../../../character-options"
import { useCharacterOptions } from "../../../hooks/usePregens"
import type { Campaign } from "../../../types"
import { CheckboxField } from "../../CheckboxField"

const LABELS: Record<CharacterOption, string> = {
    create: "Criar um personagem",
    link: "Vincular uma ficha própria",
    pregens: "Escolher um personagem preparado",
    swap: "Trocar ou devolver o preparado",
}

/** As opções valem só para os jogadores: o mestre sempre pode criar e vincular. */
export function CharacterOptions({ campaign, disabled }: { campaign: Campaign; disabled: boolean }) {
    const { options, change, pending } = useCharacterOptions(campaign)
    const closed = !options.create && !options.link && !options.pregens
    return (
        <fieldset className="min-w-0 space-y-2 rounded-2xl border border-white/10 bg-white/[0.03] p-3">
            <legend className="px-1 text-sm font-semibold text-white">O que os jogadores podem fazer</legend>
            <div className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
                {CHARACTER_OPTIONS.map((option) => (
                    <CheckboxField
                        key={option}
                        className="min-h-9"
                        labelClassName="text-white/80"
                        checked={options[option]}
                        disabled={disabled || pending}
                        onChange={(on) => change({ [option]: on })}
                    >
                        {LABELS[option]}
                    </CheckboxField>
                ))}
            </div>
            {closed && (
                <p role="status" className="text-xs text-amber-300">
                    Assim nenhum jogador consegue entrar com um personagem novo.
                </p>
            )}
            {!options.swap && options.pregens && <p className="text-xs text-white/60">Só você libera a vaga de quem já escolheu.</p>}
        </fieldset>
    )
}
