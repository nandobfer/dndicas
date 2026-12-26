"use client"

import { useState } from "react"
import { EyeOff, Loader2, Users } from "lucide-react"
import { GlassSelector } from "@/components/ui/glass-selector"
import { Button } from "@/components/ui/opex/button"
import { JournalText } from "@/features/campaign-shared/journal/JournalLists"
import { apiErrorCode, apiErrorMessage } from "@/lib/api"
import { CONCLUSION_LIMITS as L, CONCLUSION_SECTION_LABELS } from "../../conclusion/constants"
import { fromMasterNotes, hiddenSources, isDraft, readingByPlayer, suggestedAudience } from "../../conclusion/rules"
import type { ConclusionAudience, ConclusionItemDto } from "../../conclusion/types"
import type { ConclusionActions } from "../../hooks/useConclusion"
import { CheckboxField } from "../CheckboxField"
import { DialogActions, FormError, GuardedModal } from "../closing/ClosingDialog"

type Player = { id: string; name: string }
interface Row {
    /** Como o mestre leu: se mudou em outra janela, ele confere a versão atual antes de publicar. */
    item: ConclusionItemDto
    on: boolean
    mode: ConclusionAudience["mode"] | null
    /** Com o nome de quando foi escolhido: quem sair da campanha continua na linha, até o mestre tirar. */
    readers: Player[]
}
const NAMES = new Intl.ListFormat("pt-BR", { type: "conjunction" })

const start = (item: ConclusionItemDto, players: Player[]): Row => {
    const audience = suggestedAudience(item, players)
    return { item, on: true, mode: audience?.mode ?? null, readers: players.filter((player) => audience?.memberIds.includes(player.id)) }
}

/** Publicar (DND-173): quem lê o quê, antes de qualquer pessoa ler. Os textos fora da lista continuam só do mestre. */
export function PublishDialog({ items, current, players, actions, onClose }: { items: ConclusionItemDto[]; /** Como estão agora. */ current: ConclusionItemDto[]; players: Player[]; actions: ConclusionActions; onClose: () => void }) {
    const [initial] = useState(() => items.slice(0, L.batch).map((item) => start(item, players)))
    const [rows, setRows] = useState(initial)
    const busy = actions.isPending
    const set = (id: string, change: Partial<Row>) => setRows((now) => now.map((row) => (row.item.id === id ? { ...row, ...change } : row)))
    const chosen = rows.filter((row) => row.on)
    const changeOf = (row: Row) => {
        if (busy) return null
        const now = current.find((item) => item.id === row.item.id)
        if (!now || !isDraft(now)) return "gone"
        return now.revision === row.item.revision ? null : now
    }
    const plans = chosen.flatMap((row) => (row.mode ? [{ item: row.item, audience: audienceOf(row, row.mode) }] : []))
    const input = { items: plans.map(({ item, audience }) => ({ id: item.id, revision: item.revision, audience })) }
    // Sem resposta, o lote pode já ter sido publicado: a lista de agora não diz de quem foi a mudança. Repetir o mesmo pedido é seguro, e o
    // servidor é quem confirma ou recusa. Mudou qualquer escolha, já é outro pedido.
    const unanswered = actions.isError && !apiErrorCode(actions.error) && actions.variables?.type === "publish" && JSON.stringify(actions.variables.input) === JSON.stringify(input)
    // Nada sai do lote sem o mestre ver: um texto mudado ou um destinatário que saiu seguram a publicação.
    const complete = unanswered || chosen.every((row) => !changeOf(row) && (row.mode === "party" || (row.mode === "members" && row.readers.length > 0 && !leftOf(row, players).length)))
    const reading = readingByPlayer(plans, players)
    const send = () => {
        if (busy || !plans.length || !complete) return
        actions.mutate({ type: "publish", input }, { onSuccess: onClose })
    }
    return (
        <GuardedModal title={rows.length === 1 ? "Publicar este texto?" : "Publicar os textos do final?"} description="Escolha quem lê cada um. Eles aparecem no Diário e na Recordação dessas pessoas." dirty={JSON.stringify(rows) !== JSON.stringify(initial)} busy={busy} onClose={onClose}>
            {(close) => (
                <form
                    className="space-y-4 text-sm"
                    onSubmit={(event) => {
                        event.preventDefault()
                        event.stopPropagation()
                        send()
                    }}
                >
                    {!players.length && <p className="text-amber-200">Nenhum jogador na campanha ainda. O que for publicado para o grupo será lido por quem entrar depois.</p>}
                    <ul className="space-y-3" aria-label="Textos para publicar">
                        {rows.map((row) => (
                            <li key={row.item.id} className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] p-3">
                                <CheckboxField checked={row.on} disabled={busy} label={`Publicar ${row.item.title}`} onChange={(on) => set(row.item.id, { on })}>
                                    <span className="font-semibold text-white">{row.item.title}</span> <span className="text-white/60">· {CONCLUSION_SECTION_LABELS[row.item.section]}</span>
                                </CheckboxField>
                                {row.on && !unanswered && <Changed change={changeOf(row)} disabled={busy} onAccept={(item) => (set(row.item.id, { item }), actions.reset())} />}
                                {row.on && <Audience row={row} players={players} settling={unanswered} disabled={busy} onChange={(change) => set(row.item.id, change)} />}
                                {row.on && row.mode && <Warnings plan={{ item: row.item, audience: audienceOf(row, row.mode) }} players={players} />}
                            </li>
                        ))}
                    </ul>
                    {items.length > rows.length && <p className="text-white/60">São publicados até {L.batch} textos de uma vez. Os outros continuam na lista.</p>}
                    <section aria-label="Quem vai ler" className="space-y-1 rounded-xl border border-white/10 p-3" aria-live="polite">
                        <h3 className="flex items-center gap-2 font-semibold text-white">
                            <Users className="size-4" aria-hidden /> Quem vai ler
                        </h3>
                        {reading.length ? (
                            <ul className="space-y-1 text-white/80">
                                {reading.map(({ player, plans }) => (
                                    <li key={player.id}>
                                        <strong className="text-white">{player.name}</strong> vai ler: {NAMES.format(plans.map(({ item }) => item.title))}
                                    </li>
                                ))}
                            </ul>
                        ) : (
                            <p className="text-white/60">Ninguém, por enquanto.</p>
                        )}
                    </section>
                    {actions.isError && (
                        <FormError>
                            <p>{unanswered ? "Não deu para confirmar se os textos foram publicados. Tente de novo: se já foram, nada se repete." : apiErrorMessage(actions.error, "Não foi possível publicar.")}</p>
                        </FormError>
                    )}
                    <DialogActions>
                        <Button type="button" variant="ghost" disabled={busy} onClick={close}>
                            Voltar
                        </Button>
                        <Button type="submit" disabled={busy || !chosen.length || !complete}>
                            {busy && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />} {chosen.length > 1 ? `Publicar ${chosen.length} textos` : "Publicar"}
                        </Button>
                    </DialogActions>
                </form>
            )}
        </GuardedModal>
    )
}

const audienceOf = (row: Row, mode: ConclusionAudience["mode"]): ConclusionAudience => ({ mode, memberIds: mode === "members" ? row.readers.map((reader) => reader.id) : [] })
/** Escolhidos que saíram da campanha com a janela aberta. */
const leftOf = (row: Row, players: Player[]) => row.readers.filter((reader) => !players.some((player) => player.id === reader.id))

/** O texto mudou com a janela aberta: conferir a versão atual não mexe em quem lê. */
function Changed({ change, disabled, onAccept }: { change: ConclusionItemDto | "gone" | null; disabled: boolean; onAccept: (item: ConclusionItemDto) => void }) {
    if (!change) return null
    return (
        <FormError>
            {change === "gone" ? (
                <p>Este texto não está mais entre os rascunhos: foi publicado, descartado ou trocado por outra sugestão. Desmarque-o para publicar os outros.</p>
            ) : (
                <>
                    <p>Este texto mudou em outra janela. Confira como está agora:</p>
                    <div className="max-h-60 overflow-y-auto rounded-lg border border-white/10 p-2 text-white/85" tabIndex={0} role="group" aria-label={`Versão atual de ${change.title}`}>
                        <p className="font-semibold text-white">{change.title}</p>
                        <JournalText>{change.body}</JournalText>
                    </div>
                    <Button type="button" size="sm" variant="outline" disabled={disabled} aria-label={`Publicar a versão atual de ${change.title}`} onClick={() => onAccept(change)}>
                        Publicar a versão atual
                    </Button>
                </>
            )}
        </FormError>
    )
}

function Audience({ row, players, settling, disabled, onChange }: { row: Row; players: Player[]; /** O pedido sem resposta vai ser repetido como estava. */ settling: boolean; disabled: boolean; onChange: (change: Partial<Row>) => void }) {
    const { item, mode, readers } = row
    const left = leftOf(row, players)
    return (
        <div role="group" aria-label={`Quem lê ${item.title}`} className="space-y-2 pl-6">
            <GlassSelector
                size="sm"
                layoutId={`audience-${item.id}`}
                disabled={disabled}
                options={[
                    { value: "party", label: "Todo o grupo" },
                    { value: "members", label: "Só alguns" },
                ]}
                value={mode ?? undefined}
                onChange={(value) => onChange({ mode: value as Row["mode"] })}
            />
            {mode === "members" && (
                <div className="grid gap-1.5 sm:grid-cols-2">
                    {[...players, ...left].map((player) => (
                        <CheckboxField key={player.id} checked={readers.some(({ id }) => id === player.id)} disabled={disabled} label={`${player.name} lê ${item.title}`} onChange={(on) => onChange({ readers: on ? [...readers, player] : readers.filter(({ id }) => id !== player.id) })}>
                            {player.name}
                        </CheckboxField>
                    ))}
                </div>
            )}
            {mode === "members" && !settling && left.length > 0 && (
                <p role="alert" className="text-xs text-amber-300">
                    {NAMES.format(left.map((reader) => reader.name))} {left.length > 1 ? "saíram" : "saiu"} da campanha. Desmarque para publicar.
                </p>
            )}
            {(!mode || (mode === "members" && !readers.length)) && <p className="text-xs text-amber-300">{item.section === "epilogue" && !mode ? "Este personagem está sem jogador. Escolha quem lê." : "Escolha ao menos um destinatário."}</p>}
        </div>
    )
}

/** O texto pode contar a alguém algo que essa pessoa ainda não sabe. */
function Warnings({ plan, players }: { plan: { item: ConclusionItemDto; audience: ConclusionAudience }; players: Player[] }) {
    const hidden = hiddenSources(plan, players)
    const notes = fromMasterNotes(plan.item)
    if (!hidden.length && !notes) return null
    return (
        <ul className="space-y-1 pl-6 text-xs text-amber-200">
            {hidden.map(({ source, players: names }) => (
                <li key={source.id} className="flex items-start gap-1.5">
                    <EyeOff className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    <span>
                        Baseado em “{source.label}”, que {NAMES.format(names)} ainda não {names.length > 1 ? "podem" : "pode"} ler.
                    </span>
                </li>
            ))}
            {notes && (
                <li className="flex items-start gap-1.5">
                    <EyeOff className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    <span>Baseado também em anotações da sessão que só você tem. Confira se não conta um segredo.</span>
                </li>
            )}
        </ul>
    )
}
