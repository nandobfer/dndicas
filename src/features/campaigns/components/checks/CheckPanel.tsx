import { useContext, useState } from "react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { CheckModifierChips } from "@/features/campaign-shared/components/check-modifiers"
import { checkParts, modeLabels } from "../../checks/presentation"
import { checkTitle, type CheckStatus, type CheckView } from "../../checks/schema"
import { playersOf } from "../../dice/destination"
import type { ActorView } from "../../combat/schema"
import type { TableChecks } from "../../hooks/useCampaignChecks"
import { DiceContext } from "../../hooks/useCampaignDice"
import type { Campaign } from "../../types"
import { SecrecyBadge } from "../dice/RollDestination"
import { CheckOutcome } from "./CheckOutcome"
import { CheckRequestForm } from "./CheckRequestForm"

export const pendingTargets = (items: CheckView[]) => items.reduce((n, c) => n + c.targets.filter((t) => t.status === "pending").length, 0)
/** O que o cancelamento em lote encerra e o que ele preserva. */
function closingSummary(check?: CheckView) {
    const count = (status: CheckStatus) => check?.targets.filter((t) => t.status === status).length ?? 0
    const pending = count("pending"),
        done = count("done")
    const kept = done === 0 ? "Ninguém respondeu ainda." : done === 1 ? "1 resultado já enviado será mantido." : `${done} resultados já enviados serão mantidos.`
    return `${pending === 1 ? "1 teste pendente será cancelado" : `${pending} testes pendentes serão cancelados`}. ${kept}`
}
const states = { pending: "Aguardando", done: "Respondido", cancelled: "Cancelado" }

/** Painel do mestre: novo pedido e o andamento de cada jogador. */
export function CheckPanel({ campaign, checks, actors }: { campaign: Campaign; checks: TableChecks; actors: ActorView[] }) {
    const rolling = useContext(DiceContext)?.rolling ?? []
    const [asked, ask] = useState<string>()
    // As contagens acompanham respostas que cheguem com a confirmação aberta.
    const closing = checks.items.find((c) => c.id === asked)
    const players = new Map(playersOf(campaign).map((m) => [m.id, m.name]))
    const candidates = actors.flatMap((a) => {
        const player = a.kind === "character" && a.key ? players.get(a.member ?? "") : undefined
        return player ? [{ id: a.key!.split(":")[1], name: a.name, player }] : []
    })
    return (
        <div className="space-y-4 p-3">
            <CheckRequestForm candidates={candidates} disabled={!checks.live} submit={checks.open} />
            <section aria-label="Testes pedidos" className="space-y-2">
                <h3 className="font-semibold">Testes pedidos</h3>
                {checks.failed && (
                    <p role="alert" className="text-sm">
                        Não foi possível atualizar os testes.{" "}
                        <Button size="sm" variant="ghost" onClick={checks.refresh}>
                            Tentar novamente
                        </Button>
                    </p>
                )}
                {!checks.items.length && !checks.failed && <p className="text-sm text-white/70">Nenhum teste pedido nesta campanha.</p>}
                {checks.items.map((check) => {
                    const open = pendingTargets([check])
                    return (
                        <article key={check.id} aria-label={checkTitle(check)} className="space-y-2 rounded-2xl border border-white/10 bg-white/5 p-3 text-sm">
                            <div className="flex flex-wrap items-center gap-2">
                                <strong>{checkTitle(check)}</strong>
                                {check.mode !== "normal" && <span className="text-xs">{modeLabels[check.mode]}</span>}
                                {check.dc !== undefined && (
                                    <span className="text-xs font-semibold">
                                        CD {check.dc} · {check.dcShown ? "visível ao jogador" : "secreta"}
                                    </span>
                                )}
                                {check.visibility !== "public" && (
                                    <SecrecyBadge entry={{ visibility: check.visibility }} label={check.visibility === "secret" ? "Só você vê" : "Privada"} />
                                )}
                                <CheckModifierChips parts={checkParts(check.modifierParts)} />
                                {open > 1 && (
                                    <Button size="sm" variant="ghost" className="ml-auto" disabled={!checks.live} onClick={() => ask(check.id)}>
                                        Cancelar pendentes
                                    </Button>
                                )}
                            </div>
                            {check.reason && <p className="break-words text-xs text-white/80">{check.reason}</p>}
                            <ul className="space-y-1">
                                {check.targets.map((t) => (
                                    <li key={t.operation} className="flex min-h-9 flex-wrap items-center gap-2 rounded-lg bg-black/20 px-2 py-1">
                                        <span className="min-w-0 grow truncate">
                                            {t.name}
                                            {players.has(t.memberId) && <span className="text-white/60"> · {players.get(t.memberId)}</span>}
                                        </span>
                                        {t.result ? (
                                            <CheckOutcome target={t} rolling={rolling.includes(t.result.result.rollId)} />
                                        ) : (
                                            <span className={`text-xs ${t.status === "pending" ? "text-amber-200" : "text-white/60"}`}>{states[t.status]}</span>
                                        )}
                                        {t.status === "pending" && (
                                            <Button
                                                size="sm"
                                                variant="ghost"
                                                aria-label={`Cancelar o teste de ${t.name}`}
                                                disabled={!checks.live}
                                                onClick={() => void checks.cancel(check.id, t.operation)}
                                            >
                                                Cancelar
                                            </Button>
                                        )}
                                    </li>
                                ))}
                            </ul>
                        </article>
                    )
                })}
            </section>
            <ConfirmDialog
                open={!!closing}
                onOpenChange={(open) => {
                    if (!open) ask(undefined)
                }}
                title="Cancelar os testes pendentes?"
                description={closingSummary(closing)}
                confirmLabel="Cancelar pendentes"
                onConfirm={() => {
                    if (closing) void checks.cancel(closing.id)
                    ask(undefined)
                }}
            />
        </div>
    )
}
