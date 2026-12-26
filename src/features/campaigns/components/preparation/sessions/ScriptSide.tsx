"use client"

import type { ReactNode } from "react"
import { TriangleAlert, UserPlus, Users } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import type { CastMemberDto } from "../../../cast/dto"
import { CAST_ATTENTION, CAST_STATUS_LABELS, castStatus } from "../../../cast/view"
import { CHAPTER_PACE_LABELS } from "../../../chapters/constants"
import { useCampaignCast } from "../../../hooks/useCampaignCast"
import { JOURNAL_ENTRY_KIND_LABELS } from "../../../journal/constants"
import { readiness } from "../../../session-prep/resources"
import { TimingSummary } from "../../adventures/timing/TimingSummary"
import { timeText, timingWarning } from "../../../session-prep/timing"
import { castOf, missingRecords, recordItems } from "../../../session-prep/view"
import { ROUTE_LABELS } from "../../../session-routes/constants"
import { STRUCTURE_FREEDOM_LABELS } from "../../../structure/constants"
import { DurationBar } from "../chapters/SessionBoard"
import { plural } from "../materials/materials-ui"
import { usePreparationNavigation } from "../preparation-navigation"
import { RefBadge } from "./BlockText"
import { PrepCosts } from "./PrepRun"
import { useScript } from "./script-context"

function Part({ title, children }: { title: string; children: ReactNode }) {
    return (
        <section aria-label={title} className="space-y-2 rounded-2xl border border-white/10 bg-white/[0.03] p-3 text-sm text-white/80">
            <h4 className="text-xs font-semibold text-white">{title}</h4>
            {children}
        </section>
    )
}

/** Como está a ficha de alguém na mesa; em vários encontros, vale a situação de quem ainda pede atenção. */
function CastSituation({ members }: { members: readonly CastMemberDto[] }) {
    const status = CAST_ATTENTION.find((wanted) => members.some((member) => castStatus(member) === wanted))
    return status ? <p className="text-xs text-white/60">Na mesa: {CAST_STATUS_LABELS[status].toLowerCase()}</p> : null
}

/** Duração, recursos, elenco, fichas que faltam e fontes, ao lado do roteiro. */
export function ScriptSide() {
    const { dto, editable, actions, show } = useScript()
    const { timing, config, gaps, trimmed, place } = dto
    const table = readiness(dto.scenes.flatMap((scene) => scene.resources))
    const cast = castOf(dto.blocks, dto)
    const missing = missingRecords(dto.blocks, dto)
    const warning = timingWarning(timing)
    const navigation = usePreparationNavigation()
    const sheets = useCampaignCast(dto.campaignId, dto.session.id).data?.members ?? []
    const create = (rows: typeof missing) => void actions.records(dto.session.id, recordItems(rows))
    return (
        <div className="space-y-3">
            <Part title="Duração">
                {dto.route && (
                    <p className="text-xs text-white/60">
                        A sessão segue o caminho <strong className="font-semibold text-white">{ROUTE_LABELS[dto.route.key]}</strong>, e a soma abaixo é a dele.
                    </p>
                )}
                {place && (
                    <p className="text-xs text-white/60">
                        Sessão {place.at} de {place.of} da one-shot{place.last ? ": a aventura termina nela." : "."}
                    </p>
                )}
                {timing.slack !== undefined && <DurationBar minutes={timing.required} target={timing.target! - timing.slack} slack={timing.slack} optional={timing.optional} />}
                <p>
                    {timeText(timing.required)} em cenas obrigatórias{timing.optional > 0 && ` e ${timeText(timing.optional)} em opcionais`}
                    {timing.target ? `. O grupo joga ${timeText(timing.target)}${timing.slack === undefined ? "" : `, com ${timeText(timing.slack)} de folga`}.` : "."}
                </p>
                {timing.missing > 0 && <p className="text-xs text-white/60">{plural(timing.missing, ["cena sem duração", "cenas sem duração"])}: a soma está incompleta.</p>}
                {warning && (
                    <p className="flex items-start gap-1.5 text-xs text-amber-200">
                        <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden /> {warning}
                    </p>
                )}
                <TimingSummary campaignId={dto.campaignId} />
            </Part>
            <Part title="Recursos da mesa">
                <p>{table.total ? `${table.ready} de ${table.total} prontos. O detalhe está no fim de cada cena.` : "Nenhuma cena pede recursos ainda."}</p>
            </Part>
            {cast.length > 0 && (
                <Part title="Elenco">
                    <ul className="space-y-2">
                        {cast.map((member) => (
                            <li key={member.key} className="space-y-0.5">
                                <RefBadge name={member.name} value={member.ref} known={dto} />
                                <CastSituation members={sheets.filter((row) => (member.ref?.type === "entry" && row.entry?.id === member.ref.id) || row.name === member.name)} />
                                <p className="flex flex-wrap gap-x-2 text-xs">
                                    {member.scenes.map((id) => {
                                        const at = dto.scenes.findIndex((scene) => scene.id === id)
                                        return (
                                            at >= 0 && (
                                                <button key={id} type="button" className="rounded text-white/60 underline-offset-2 hover:text-white hover:underline" title={dto.scenes[at]!.title} onClick={() => show(id)}>
                                                    Cena {at + 1}
                                                </button>
                                            )
                                        )
                                    })}
                                </p>
                            </li>
                        ))}
                    </ul>
                    {navigation && (
                        <Button size="sm" variant="outline" onClick={() => navigation.go({ cast: true })}>
                            <Users aria-hidden /> Abrir elenco da mesa
                        </Button>
                    )}
                </Part>
            )}
            {missing.length > 0 && (
                <Part title="Ainda sem ficha">
                    <p className="text-xs text-white/60">Só estão no roteiro. A ficha é criada no diário como “Só mestre”, e quem já existe é ligado em vez de repetido. Cada documento ganha a sua.</p>
                    <ul className="space-y-1.5">
                        {missing.map((row) => (
                            <li key={`${row.blockId}:${row.rowId}`} className="flex items-center gap-2">
                                <button type="button" className="min-w-0 flex-1 break-words rounded text-left underline-offset-2 hover:text-white hover:underline" onClick={() => show(row.blockId)}>
                                    {row.name} <span className="text-xs text-white/50">{JOURNAL_ENTRY_KIND_LABELS[row.kind]}</span>
                                </button>
                                {editable && (
                                    <Button size="sm" variant="ghost" disabled={actions.busy} aria-label={`Criar ficha de ${row.name}`} onClick={() => create([row])}>
                                        <UserPlus aria-hidden /> Criar
                                    </Button>
                                )}
                            </li>
                        ))}
                    </ul>
                    {editable && missing.length > 1 && (
                        <Button size="sm" variant="outline" disabled={actions.busy} onClick={() => create(missing)}>
                            <UserPlus aria-hidden /> Criar todas
                        </Button>
                    )}
                </Part>
            )}
            {dto.run && !dto.run.manual && (
                <Part title="Como foi preparada">
                    <p className="text-xs text-white/70">
                        {STRUCTURE_FREEDOM_LABELS[config.freedom]} · ritmo {CHAPTER_PACE_LABELS[config.pace].toLowerCase()}
                    </p>
                    {config.guidance && <p className="whitespace-pre-line break-words text-xs text-white/70">“{config.guidance}”</p>}
                    {config.scopes.length > 0 ? (
                        <ul aria-label="Trecho das fontes" className="space-y-1 text-xs text-white/70">
                            {config.scopes.map((scope, i) => (
                                <li key={i}>
                                    {scope.title}, {scope.from === scope.to ? `página ${scope.from}` : `páginas ${scope.from} a ${scope.to}`}
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <p className="text-xs text-white/60">Sem trecho das fontes: a IA partiu do plano.</p>
                    )}
                    {gaps.map((gap) => (
                        <p key={gap.materialId} className="text-xs text-amber-200">
                            Ficou de fora por falta de leitura: {plural(gap.parts, ["parte", "partes"])} de “{gap.title}”.
                        </p>
                    ))}
                    {trimmed > 0 && <p className="text-xs text-amber-200">Ficou de fora por falta de espaço: {plural(trimmed, ["parte", "partes"])} das fontes. Prepare de novo para usar todas.</p>}
                    <PrepCosts run={dto.run} />
                </Part>
            )}
        </div>
    )
}
