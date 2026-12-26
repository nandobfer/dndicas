"use client"

import Link from "next/link"
import { useContext, useState } from "react"
import { ArrowLeft, Flag, Loader2, PenLine, Send, Sparkles, TriangleAlert } from "lucide-react"
import { toast } from "sonner"
import { EmptyState } from "@/components/feedback/EmptyState"
import { ErrorState } from "@/components/feedback/ErrorState"
import { Button } from "@/components/ui/opex/button"
import { apiErrorMessage } from "@/lib/api"
import { CONCLUSION_FAILURES, CONCLUSION_SECTION_HINTS, CONCLUSION_SECTION_LABELS, CONCLUSION_SECTIONS, CONCLUSION_STAGE_LABELS, type ConclusionSection } from "../../conclusion/constants"
import { isDraft } from "../../conclusion/rules"
import type { ConclusionDto, ConclusionItemDto } from "../../conclusion/types"
import { lostAccess } from "../../hooks/useCampaignWorld"
import { useConclusion, useConclusionActions, type ConclusionAction } from "../../hooks/useConclusion"
import { campaignRoutes } from "../../routes"
import type { Campaign } from "../../types"
import { CampaignQuery } from "../call/CampaignCallProvider"
import { ReplayButton } from "../adventures/ReplayButton"
import { CampaignJournalButton } from "../journal/JournalWindow"
import { costText } from "../preparation/materials/materials-ui"
import { ConclusionItem } from "./ConclusionItem"
import { ConclusionSkeleton } from "./ConclusionSkeleton"
import { PublishDialog } from "./PublishDialog"
import { StoryChoiceForm, StoryDialog } from "./StoryChoice"
import { TextDialog, type TextStart } from "./TextDialog"

/** `/campanhas/[id]/final` (DND-173): os textos do final, só do mestre. A campanha vem do layout da rota. */
export function ConclusionPage({ campaignId }: { campaignId: string }) {
    const query = useContext(CampaignQuery)
    if (!query) throw new Error("ConclusionPage precisa do CampaignScope do layout da campanha")
    const campaign = query.data
    const back = (
        <Link href={campaignRoutes.detail(campaignId)} className="inline-flex items-center gap-1 text-sm text-white/60 hover:text-white">
            <ArrowLeft className="h-4 w-4" aria-hidden /> Voltar à campanha
        </Link>
    )
    if (query.isLoading) return <ConclusionSkeleton />
    if (!campaign || lostAccess(query.error))
        return (
            <div className="space-y-6">
                {back}
                {lostAccess(query.error) ? <EmptyState icon={Flag} title="Campanha não encontrada" description="Ela não existe ou você não participa dela." /> : <ErrorState title="Não foi possível abrir o final da história" onRetry={() => void query.refetch()} />}
            </div>
        )
    if (campaign.me.role !== "owner" || campaign.kind === "adventure")
        return (
            <div className="space-y-6">
                {back}
                {campaign.kind === "adventure" ? <EmptyState icon={Flag} title="Uma aventura não tem final" description="O final é de cada campanha que nasce dela." /> : <EmptyState icon={Flag} title="Só o mestre escreve o final" description="O que ele publicar para você aparece no Diário." />}
            </div>
        )
    return <Ending key={`${campaign.id}:${campaign.me.id}`} campaign={campaign} back={back} />
}

function Ending({ campaign, back }: { campaign: Campaign; back: React.ReactNode }) {
    const { data, isError, error, refetch } = useConclusion(campaign.id)
    return (
        <div className="flex min-w-0 flex-col gap-6" data-testid="campaign-conclusion-page">
            <header className="space-y-2">
                {back}
                <div className="flex flex-wrap items-center gap-2">
                    <Flag className="h-6 w-6 shrink-0" style={{ color: campaign.me.primaryColor }} aria-hidden />
                    <h1 className="min-w-0 break-words text-2xl font-semibold text-white">{campaign.name}</h1>
                    <span className="text-sm text-white/60">Final da história</span>
                    <div className="flex flex-wrap gap-2 sm:ml-auto">
                        <CampaignJournalButton campaignId={campaign.id} />
                    </div>
                </div>
            </header>
            {data ? (
                <>
                    {isError && (
                        <p role="alert" className="text-sm text-amber-300">
                            Não foi possível atualizar o final. O que está na tela pode ter mudado.
                        </p>
                    )}
                    <Texts campaign={campaign} data={data} />
                </>
            ) : isError ? (
                <ErrorState title="Não foi possível carregar o final da história" description={apiErrorMessage(error, "Tente de novo.")} onRetry={() => void refetch()} />
            ) : (
                <ConclusionSkeleton />
            )}
        </div>
    )
}

function Texts({ campaign, data }: { campaign: Campaign; data: ConclusionDto }) {
    const campaignId = campaign.id
    const { story, run, items, characters, npcs, players, unreviewed } = data
    const quick = useConclusionActions(campaignId)
    const dialog = useConclusionActions(campaignId)
    const [deciding, decide] = useState(false)
    const [writing, setWriting] = useState<TextStart | null>(null)
    const [publishing, setPublishing] = useState<ConclusionItemDto[] | null>(null)
    const concluded = story.status === "concluded"
    const editable = story.canEdit && concluded
    const drafts = items.filter(isDraft)
    const discarded = items.filter((item) => item.status === "discarded")
    const act = (action: ConclusionAction) => quick.mutate(action, { onError: (error) => void toast.error(apiErrorMessage(error, "Não foi possível concluir. Verifique a conexão e tente de novo.")) })
    const write = (start: TextStart) => {
        dialog.reset()
        setWriting(start)
    }
    const publish = (rows: ConclusionItemDto[]) => {
        dialog.reset()
        setPublishing(rows)
    }
    const has = (section: ConclusionSection, id: string) => items.some((item) => item.section === section && item.subject?.id === id && item.status !== "discarded")
    const card = (item: ConclusionItemDto) => (
        <li key={item.id}>
            <ConclusionItem
                campaignId={campaignId}
                item={item}
                players={players}
                editable={editable}
                busy={quick.isPending}
                onEdit={() => write({ section: item.section, item, subject: item.subject ?? undefined })}
                onPublish={() => publish([item])}
                onDiscard={() => act({ type: "discard", id: item.id, revision: item.revision })}
                onRestore={() => act({ type: "restore", id: item.id, revision: item.revision })}
            />
        </li>
    )
    const add = (section: ConclusionSection) => {
        if (section === "epilogue")
            return characters
                .filter((row) => !has(section, row.id))
                .map((row) => (
                    <Button key={row.id} size="sm" variant="outline" onClick={() => write({ section, subject: { kind: "character", id: row.id, name: row.name } })}>
                        <PenLine aria-hidden /> Escrever o de {row.name}
                    </Button>
                ))
        if (section === "summary" && items.some((item) => item.section === section && item.status !== "discarded")) return null
        return (
            <Button size="sm" variant="outline" aria-label={`Escrever: ${CONCLUSION_SECTION_LABELS[section]}`} disabled={section === "npc" && npcs.every((row) => has(section, row.id))} onClick={() => write({ section })}>
                <PenLine aria-hidden /> Escrever
            </Button>
        )
    }
    return (
        <>
            {concluded ? (
                <section aria-label="Situação da história" className="flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-4 text-sm text-white/80">
                    <p className="mr-auto min-w-0">
                        História concluída{story.decidedAt ? ` em ${new Date(story.decidedAt).toLocaleDateString("pt-BR")}` : ""}. Os textos são opcionais: publique os que quiser, para quem quiser.
                    </p>
                    <ReplayButton source={campaign} size="sm" variant="outline" />
                    {story.canEdit && (
                        <Button size="sm" variant="ghost" onClick={() => decide(true)}>
                            Mudar de ideia
                        </Button>
                    )}
                </section>
            ) : (
                <section aria-label="Situação da história" className="space-y-3 rounded-xl border border-white/10 bg-white/[0.03] p-4">
                    <div className="text-sm">
                        <h2 className="font-semibold text-white">A história está em andamento</h2>
                        <p className="text-white/65">Conclua a história para escrever o final.{items.length > 0 && " Os textos que já existem ficam guardados, e o que foi publicado continua no Diário."}</p>
                    </div>
                    {story.canEdit && <StoryChoiceForm campaignId={campaignId} story={story} />}
                </section>
            )}
            {!story.canEdit && <p className="text-sm text-white/60">Campanha arquivada. O final fica disponível só para consulta.</p>}
            {editable && unreviewed && (
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-2.5 text-sm text-amber-100">
                    <TriangleAlert className="size-4 shrink-0" aria-hidden />
                    <span>A revisão de “{unreviewed.title}” ainda não foi publicada. As sugestões usam só o que já foi confirmado.</span>
                    <Link href={campaignRoutes.analysis(campaignId, unreviewed.analysisId)} className="font-medium underline underline-offset-2">
                        Revisar a sessão
                    </Link>
                </p>
            )}
            {editable && <Suggestions run={run} pending={quick.isPending} onPropose={() => act({ type: "propose" })} onStop={() => act({ type: "stop" })} />}
            {editable && drafts.length > 1 && (
                <div className="flex justify-end">
                    <Button onClick={() => publish(drafts)}>
                        <Send aria-hidden /> Publicar vários ({drafts.length})
                    </Button>
                </div>
            )}
            {(concluded || items.length > 0) &&
                CONCLUSION_SECTIONS.map((section) => {
                    const rows = items.filter((item) => item.section === section && item.status !== "discarded")
                    return (
                        <section key={section} aria-label={CONCLUSION_SECTION_LABELS[section]} className="space-y-3">
                            <div className="flex flex-wrap items-start gap-2">
                                <div className="mr-auto min-w-0">
                                    <h2 className="text-lg font-semibold text-white">{CONCLUSION_SECTION_LABELS[section]}</h2>
                                    <p className="text-sm text-white/60">{CONCLUSION_SECTION_HINTS[section]}</p>
                                </div>
                                {editable && add(section)}
                            </div>
                            {rows.length ? <ul className="space-y-3">{rows.map(card)}</ul> : <p className="rounded-xl border border-dashed border-white/10 px-4 py-5 text-center text-sm text-white/55">{section === "epilogue" && !characters.length ? "Nenhum personagem na campanha ainda." : "Nada escrito aqui."}</p>}
                        </section>
                    )
                })}
            {discarded.length > 0 && (
                <details className="space-y-3">
                    <summary className="w-fit cursor-pointer rounded text-sm text-white/70 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">Descartados ({discarded.length})</summary>
                    <ul className="mt-3 space-y-3">{discarded.map(card)}</ul>
                </details>
            )}
            {deciding && <StoryDialog campaignId={campaignId} onClose={() => decide(false)} />}
            {writing && <TextDialog campaignId={campaignId} start={writing} items={items} npcs={npcs.filter((row) => !has("npc", row.id))} actions={dialog} onClose={() => setWriting(null)} />}
            {publishing && <PublishDialog items={publishing} current={items} players={players} actions={dialog} onClose={() => setPublishing(null)} />}
        </>
    )
}

/** Opcional e paga: nada começa sem este botão, e nada do que o mestre escreveu ou ajustou é trocado. */
function Suggestions({ run, pending, onPropose, onStop }: { run: ConclusionDto["run"]; pending: boolean; onPropose: () => void; onStop: () => void }) {
    const running = run.state === "running"
    const { progress } = run
    return (
        <section aria-label="Sugestões da IA" className="flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5 text-sm text-white/80">
            {running ? <Loader2 className="size-4 shrink-0 animate-spin text-primary motion-reduce:animate-none" aria-hidden /> : <Sparkles className="size-4 shrink-0 text-primary" aria-hidden />}
            <div className="mr-auto min-w-0 flex-1 basis-56">
                <p role="status">
                    {running
                        ? progress
                            ? `${CONCLUSION_STAGE_LABELS[progress.stage]}${progress.total > 1 ? ` · ${progress.done} de ${progress.total}` : ""}`
                            : "Preparando as sugestões"
                        : run.state === "ready"
                          ? "Sugestões prontas. Confira cada uma antes de publicar."
                          : "A IA sugere os textos a partir do que o grupo jogou. Nada é publicado sozinho."}
                </p>
                {running && <p className="text-xs text-white/55">Você pode escrever enquanto isso, ou sair desta página.</p>}
                {run.failure && <p className="text-amber-100">{CONCLUSION_FAILURES[run.failure]}</p>}
                {run.failure && <p className="text-xs text-white/55">Você pode escrever o final sem a IA. Tentar de novo aproveita o que já foi lido.</p>}
                {!running && run.left > 0 && <p className="text-xs text-white/55">{run.left === 1 ? "1 fato antigo não coube" : `${run.left} fatos antigos não couberam`} na leitura.</p>}
                {!run.available && <p className="text-white/60">A IA está desligada. Escreva os textos você mesmo.</p>}
                {run.cost.calls > 0 && <p className="text-xs text-white/50">Gasto até aqui: {costText(run.cost.usd)}</p>}
            </div>
            {running ? (
                <Button size="sm" variant="ghost" disabled={pending} onClick={onStop}>
                    Parar
                </Button>
            ) : (
                <Button size="sm" variant="outline" disabled={pending || !run.available} onClick={onPropose}>
                    {run.state === "failed" ? "Tentar de novo" : run.round > 0 ? "Sugerir outra vez" : "Sugerir com IA"}
                </Button>
            )}
        </section>
    )
}
