"use client"

import { useState } from "react"
import { Play } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Checkbox } from "@/core/ui/checkbox"
import { randomId } from "@/lib/random-id"
import { requestOpenCombat } from "../../combat/open-combat"
import type { EncounterDto } from "../../encounters/dto"
import { downed, entered, fights } from "../../encounters/lineup"
import { listText, plural, startBlocker } from "../../encounters/view"
import type { EncounterActions } from "../../hooks/useCampaignEncounters"
import { IssueList } from "../preparation/encounters/encounter-ui"

/** O mesmo início na preparação e no Escudo: o botão, a confirmação e, ao concluir, a janela de Combate se a mesa estiver aberta. */
export function StartEncounter({ dto, actions, disabled = false }: { dto: EncounterDto; actions: EncounterActions; disabled?: boolean }) {
    const [asked, ask] = useState(false)
    return (
        <>
            <Button size="sm" disabled={disabled || !dto.canEdit || actions.busy || !!startBlocker(dto)} onClick={() => ask(true)}>
                <Play aria-hidden /> Iniciar encontro
            </Button>
            {asked && (
                <StartEncounterDialog
                    dto={dto}
                    actions={actions}
                    close={() => ask(false)}
                    started={() => {
                        ask(false)
                        requestOpenCombat(dto.campaignId)
                    }}
                />
            )}
        </>
    )
}

/**
 * A confirmação vale para o que a janela mostrou ao abrir. `stale`: o combate, a cena ou as posições mudaram, e o mestre confere de novo.
 */
export function useSeen(stamp: string) {
    const [seen, see] = useState(stamp)
    return { seen, stale: seen !== stamp, again: () => see(stamp) }
}
export function StaleNotice({ again }: { again: () => void }) {
    return (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-400/40 bg-amber-500/10 p-3 text-amber-100">
            <span className="mr-auto min-w-0">A mesa mudou depois que você abriu esta janela. O resumo já está atualizado: confira antes de confirmar.</span>
            <Button size="sm" variant="outline" onClick={again}>
                Já conferi
            </Button>
        </div>
    )
}

/** O que vai acontecer ao iniciar, antes de acontecer. O mesmo pedido repetido não cria nada em dobro. */
function StartEncounterDialog({ dto, actions, close, started }: { dto: EncounterDto; actions: EncounterActions; close: () => void; started: () => void }) {
    // Um pedido por janela: tentar de novo depois de uma queda devolve o que já foi feito.
    const [operation] = useState(randomId)
    const units = entered(dto.units, dto.waves).filter((unit) => unit.npcId)
    const heroes = dto.heroes.filter((hero) => !hero.out && !hero.elsewhere)
    const rows = [...heroes.map((hero) => ({ key: `character:${hero.characterId}`, name: hero.name, down: downed(hero) })), ...units.filter(fights).map((unit) => ({ key: `npc:${unit.npcId}`, name: units.some((other) => other.castId === unit.castId && other.key !== unit.key) ? `${unit.name} ${unit.slot}` : unit.name, down: downed(unit) }))]
    const [benched, bench] = useState<ReadonlySet<string>>(() => new Set(rows.filter(({ down }) => down).map(({ key }) => key)))
    const [accept, agree] = useState(false)
    const { seen, stale, again } = useSeen(dto.stamps.start)
    const [failure, fail] = useState<string>()
    const problems = dto.problems.start
    const joining = dto.combat.status !== "ended" && !dto.combat.mine
    const present = [...units, ...heroes].filter((row) => row.tokenId).length
    const drafted = [...units, ...heroes].filter((row) => !row.tokenId && row.draftId).length
    const fresh = units.length + heroes.length - present - drafted
    const unplaced = heroes.filter((hero) => !hero.position && !hero.tokenId && !hero.draftId)
    const elsewhere = [...dto.units.filter((unit) => unit.listed && !unit.out && unit.elsewhere), ...dto.heroes.filter((hero) => !hero.out && hero.elsewhere)]
    const without = entered(dto.units, dto.waves).filter((unit) => !unit.npcId)
    const hidden = units.filter((unit) => unit.hidden).length

    const confirm = async () => {
        fail(undefined)
        const valid = new Set(rows.map(({ key }) => key))
        const reply = await actions.start({ operation, seen, join: joining, accept, benched: [...benched].filter((key) => valid.has(key)) })
        if (!reply.ok) return fail(reply.message)
        toast.success("Encontro na mesa. Confira as rolagens e inicie o combate.")
        started()
    }
    return (
        <ConfirmDialog
            open
            onOpenChange={(open) => !open && close()}
            title={joining ? "Entrar no combate atual?" : `Iniciar “${dto.script.title || "encontro"}”?`}
            description={joining ? "Já existe um combate em andamento. As criaturas deste encontro entram nele, sem mudar rodada, ordem ou vida de quem já está lutando." : `O combate fica montado em “${dto.scene?.name}”, esperando as rolagens do grupo. Você decide quando começar.`}
            items={[
                fresh > 0 && `${plural(fresh, "token novo", "tokens novos")} na cena`,
                drafted > 0 && `${plural(drafted, "token", "tokens")} da preparação ${drafted === 1 ? "vai" : "vão"} para a mesa`,
                present > 0 && `${plural(present, "token", "tokens")} já na mesa ${present === 1 ? "continua" : "continuam"} onde ${present === 1 ? "está" : "estão"}`,
                hidden > 0 && `${plural(hidden, "criatura marcada como oculta", "criaturas marcadas como ocultas")}`,
                unplaced.length > 0 && `Sem posição, entram na entrada do grupo: ${listText(unplaced.map(({ name }) => name))}`,
                elsewhere.length > 0 && `Em outro andar, não são trazidos: ${listText([...new Set(elsewhere.map(({ name }) => name))])}`,
                without.length > 0 && `Sem ficha, ficam de fora: ${listText([...new Set(without.map(({ name }) => name))])}`,
            ].filter((row): row is string => !!row)}
            confirmLabel={joining ? "Entrar no combate atual" : "Iniciar encontro"}
            pending={actions.busy}
            confirmDisabled={stale || (problems.length > 0 && !accept) || !units.length}
            onConfirm={() => void confirm()}
        >
            <div className="max-h-[40dvh] space-y-3 overflow-y-auto text-sm">
                {stale && (
                    <StaleNotice
                        again={() => {
                            // O aceite era para as posições de antes.
                            agree(false)
                            fail(undefined)
                            again()
                        }}
                    />
                )}
                <fieldset className="space-y-1.5">
                    <legend className="mb-1 text-xs font-semibold text-muted-foreground">Quem entra no combate</legend>
                    {rows.map(({ key, name, down }) => (
                        <label key={key} htmlFor={`luta-${key}`} className="flex cursor-pointer items-center gap-2">
                            <Checkbox
                                id={`luta-${key}`}
                                checked={!benched.has(key)}
                                onCheckedChange={(on) =>
                                    bench((now) => {
                                        const next = new Set(now)
                                        if (on) next.delete(key)
                                        else next.add(key)
                                        return next
                                    })
                                }
                            />
                            <span className="min-w-0 break-words">{name}</span>
                            {down && <span className="text-xs text-amber-200">0 PV</span>}
                        </label>
                    ))}
                </fieldset>
                {problems.length > 0 && (
                    <div className="space-y-2 rounded-xl border border-red-400/40 bg-red-500/10 p-3">
                        <IssueList issues={problems} label="Problemas de posição" />
                        <label htmlFor="aceitar-posicoes" className="flex cursor-pointer items-center gap-2">
                            <Checkbox id="aceitar-posicoes" checked={accept} onCheckedChange={(on) => agree(on === true)} /> Iniciar assim mesmo
                        </label>
                    </div>
                )}
                <p className="text-xs text-muted-foreground">O “Desfazer” da mesa não desfaz o início. Os tokens podem ser removidos um a um.</p>
                {failure && (
                    <p role="alert" className="text-amber-200">
                        {failure}
                    </p>
                )}
            </div>
        </ConfirmDialog>
    )
}
