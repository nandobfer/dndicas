"use client"

import { Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { randomId } from "@/lib/random-id"
import { AREA_LABELS, ENCOUNTER_LIMITS as L } from "../../../encounters/constants"
import type { EncounterDto } from "../../../encounters/dto"
import { inWave } from "../../../encounters/lineup"
import type { WaveInput } from "../../../encounters/schema"
import { groupUnits, listText } from "../../../encounters/view"
import { Panel, SavedText, type PanelProps } from "./encounter-ui"

const NONE = "nenhuma"

/** Reforços: quem entra depois, por onde e o que lembra o mestre de chamar. Nada entra sozinho. */
export function WavesPanel({ dto, actions, editable }: PanelProps) {
    const { waves } = dto
    const add = () => {
        const names = new Set(waves.map(({ name }) => name))
        let n = waves.length + 1
        while (names.has(`Reforço ${n}`)) n++
        void actions.edit({ type: "wave", wave: { id: randomId(), name: `Reforço ${n}`, trigger: "", round: null, entryId: null } })
    }
    return (
        <Panel
            title="Reforços"
            aside={
                <Button size="sm" variant="outline" disabled={!editable || waves.length >= L.waves || actions.busy} onClick={add}>
                    <Plus aria-hidden /> Novo reforço
                </Button>
            }
        >
            <p className="text-sm text-white/60">O Escudo lembra você na hora marcada, mas o reforço só entra quando você chamar. Até lá, os jogadores não recebem nada sobre ele.</p>
            <ul className="space-y-3">
                {waves.map((wave) => (
                    <WaveRow key={wave.id} wave={wave} dto={dto} actions={actions} editable={editable && !wave.appliedAt} />
                ))}
            </ul>
        </Panel>
    )
}

function WaveRow({ wave, dto, actions, editable }: { wave: EncounterDto["waves"][number]; dto: EncounterDto; actions: PanelProps["actions"]; editable: boolean }) {
    const { appliedAt, ...input } = wave
    const save = (patch: Partial<WaveInput>) => actions.edit({ type: "wave", wave: { ...input, ...patch } })
    const entries = dto.areas.filter((area) => area.kind === "entry")
    const units = inWave(dto.units, dto.waves, wave.id)
    return (
        <li aria-label={wave.name} className="space-y-3 rounded-xl border border-white/10 p-3">
            <div className="flex items-end gap-2">
                <div className="min-w-0 flex-1">
                    <SavedText label="Nome do reforço" required value={wave.name} max={L.name} disabled={!editable} onSave={(name) => save({ name })} />
                </div>
                {appliedAt ? (
                    <span className="rounded-full border border-emerald-400/40 px-2.5 py-1 text-xs text-emerald-200">Já entrou</span>
                ) : (
                    <Button size="icon" variant="ghost" aria-label={`Remover ${wave.name}`} title="As criaturas ficam fora do encontro" disabled={!editable} onClick={() => void actions.edit({ type: "wave-remove", id: wave.id })}>
                        <Trash2 aria-hidden />
                    </Button>
                )}
            </div>
            <SavedText label="Quando chamar" multiline placeholder="Ex.: quando o alarme tocar" value={wave.trigger} max={L.text} disabled={!editable} onSave={(trigger) => save({ trigger })} />
            <div className="grid gap-3 sm:grid-cols-2">
                <SavedText
                    label="Lembrar na rodada (opcional)"
                    value={wave.round === null ? "" : String(wave.round)}
                    max={2}
                    disabled={!editable}
                    onSave={async (text) => {
                        const digits = text.replace(/\D/g, "")
                        return save({ round: digits ? Math.min(L.rounds, Math.max(1, Number(digits))) : null })
                    }}
                />
                <div className="min-w-0 space-y-1">
                    <p className="text-sm font-medium" id={`entrada-${wave.id}`}>
                        Por onde entra
                    </p>
                    <Select value={wave.entryId ?? NONE} disabled={!editable} onValueChange={(value) => void save({ entryId: value === NONE ? null : value })}>
                        <SelectTrigger aria-labelledby={`entrada-${wave.id}`}>
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value={NONE}>Sem entrada marcada</SelectItem>
                            {entries.map((area, i) => (
                                <SelectItem key={area.id} value={area.id}>
                                    {area.name || `${AREA_LABELS.entry} ${i + 1}`}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                    {!entries.length && <p className="text-xs text-white/60">Marque uma “Entrada de reforço” na aba Mapa.</p>}
                </div>
            </div>
            <p className="text-xs text-white/70">{units.length ? `Entram: ${listText(groupUnits(units).map(({ name, units: rows }) => (rows.length > 1 ? `${rows.length}× ${name}` : name)))}.` : "Ninguém ainda. Escolha quem entra na aba Dificuldade."}</p>
        </li>
    )
}
