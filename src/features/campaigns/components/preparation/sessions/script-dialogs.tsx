"use client"

import { useId, useState } from "react"
import { ArrowLeft, Eye, History, Loader2, RotateCcw, Save, Sparkles } from "lucide-react"
import { ErrorState } from "@/components/ui/error-state"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalFooter, GlassModalHeader, GlassModalTitle } from "@/components/ui/glass-modal"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Field } from "@/components/ui/opex/field"
import { Input } from "@/components/ui/opex/input"
import { Label } from "@/components/ui/opex/label"
import { Textarea } from "@/components/ui/opex/textarea"
import { randomId } from "@/lib/random-id"
import { usePrepVersion, usePrepVersions } from "../../../hooks/useCampaignSessionPrep"
import { PLAN_LIMITS } from "../../../plan/constants"
import { PREP_LIMITS, PREP_REWRITE_LABELS, PREP_VERSION_LABELS } from "../../../session-prep/constants"
import type { PrepBlockDto, PrepVersionDetailDto, PrepVersionDto } from "../../../session-prep/dto"
import { fitsPlace } from "../../../session-prep/constants"
import { blocksIn, sessionEnds } from "../../../session-prep/view"
import { plural, shortDate } from "../materials/materials-ui"
import { BlockHeading, blockTitle } from "./BlockCard"
import { BlockText } from "./BlockText"
import { useScript, type ScriptDialog } from "./script-context"

/** Janelas da página do roteiro. Fecham sozinhas se o que elas citam sair do roteiro. */
export function ScriptDialogs({ dialog, onClose }: { dialog: ScriptDialog; onClose: () => void }) {
    const { dto, actions } = useScript()
    const sessionId = dto.session.id
    const block = "id" in dialog ? dto.blocks.find((row) => row.id === dialog.id) : undefined
    const scene = "id" in dialog ? dto.scenes.find((row) => row.id === dialog.id) : undefined
    const run = async (action: Promise<unknown>) => {
        await action
        onClose()
    }
    switch (dialog.type) {
        case "rewrite":
            return <RewriteDialog dialog={dialog} onClose={onClose} />
        case "scene":
            return dialog.id && !scene ? null : <SceneDialog id={dialog.id} title={scene?.title ?? ""} summary={scene?.summary ?? ""} onClose={onClose} />
        case "place":
            return block ? <PlaceDialog block={block} onClose={onClose} /> : null
        case "remove-scene":
            return (
                scene && (
                    <ConfirmDialog
                        open
                        onOpenChange={(open) => !open && onClose()}
                        title={`Remover “${scene.title}”?`}
                        description="A cena e o roteiro dela saem da sessão, também na linha do tempo. Uma cópia de agora fica no histórico, e a IA não a traz de volta."
                        confirmLabel="Remover"
                        variant="destructive"
                        pending={actions.busy}
                        onConfirm={() => void run(actions.scene(sessionId, dto.planRevision, { type: "remove", id: scene.id }))}
                    />
                )
            )
        case "remove-block":
            return (
                block && (
                    <ConfirmDialog
                        open
                        onOpenChange={(open) => !open && onClose()}
                        title={`Remover “${blockTitle(block)}”?`}
                        description="Uma cópia de agora fica no histórico, e a IA não traz este trecho de volta ao preparar de novo."
                        confirmLabel="Remover"
                        variant="destructive"
                        pending={actions.busy}
                        onConfirm={() => void run(actions.block(sessionId, block, { type: "remove" }))}
                    />
                )
            )
        case "versions":
            return <VersionsDialog blockId={dialog.blockId} onClose={onClose} />
    }
}

const REWRITE_TEXT = {
    redo: "A IA escreve de novo. Se você já editou o texto, a versão nova aparece ao lado dele, e você escolhe.",
    deepen: "A IA acrescenta detalhes ao que está salvo, sem apagar o que você escreveu.",
    alternative: "A IA escreve outra versão, que aparece ao lado da atual. Você escolhe com qual ficar.",
}

function RewriteDialog({ dialog: { mode, target, title }, onClose }: { dialog: Extract<ScriptDialog, { type: "rewrite" }>; onClose: () => void }) {
    const { dto, actions } = useScript()
    const id = useId()
    const [guidance, setGuidance] = useState("")
    const send = async () => {
        if ((await actions.rewrite(dto.session.id, dto.run?.revision ?? 0, { mode, target, guidance })) === "saved") onClose()
    }
    return (
        <GlassModal open onOpenChange={(open) => !open && !actions.busy && onClose()}>
            <GlassModalContent size="md">
                <GlassModalHeader>
                    <GlassModalTitle>
                        {PREP_REWRITE_LABELS[mode]}: {title}
                    </GlassModalTitle>
                    <GlassModalDescription>{target.type === "scene" ? "A IA escreve o roteiro desta cena de novo. O que você editou ganha uma sugestão ao lado, e o que bloqueou não muda. As outras cenas ficam como estão." : `${REWRITE_TEXT[mode]} O resto do roteiro não muda.`}</GlassModalDescription>
                </GlassModalHeader>
                <div className="mt-4 space-y-1.5">
                    <Label htmlFor={id}>
                        O que você quer? <span className="font-normal text-white/50">(opcional)</span>
                    </Label>
                    <Textarea id={id} rows={4} maxLength={PREP_LIMITS.guidance} value={guidance} placeholder="Ex.: mais tenso, e com uma saída sem combate." onChange={(event) => setGuidance(event.target.value)} />
                </div>
                <GlassModalFooter>
                    <Button variant="ghost" disabled={actions.busy} onClick={onClose}>
                        Cancelar
                    </Button>
                    <Button disabled={actions.busy} onClick={() => void send()}>
                        {actions.busy ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Sparkles aria-hidden />} {PREP_REWRITE_LABELS[mode]}
                    </Button>
                </GlassModalFooter>
            </GlassModalContent>
        </GlassModal>
    )
}

function SceneDialog({ id, title: before, summary: text, onClose }: { id: string | null; title: string; summary: string; onClose: () => void }) {
    const { dto, actions, show } = useScript()
    const scope = useId()
    const [title, setTitle] = useState(before)
    const [summary, setSummary] = useState(text)
    const save = async () => {
        const created = id ?? randomId()
        const result = await actions.scene(dto.session.id, dto.planRevision, id ? { type: "edit", id, title: title.trim(), summary } : { type: "add", id: created, title: title.trim(), index: null })
        if (result !== "saved") return
        onClose()
        show(created)
    }
    return (
        <GlassModal open onOpenChange={(open) => !open && !actions.busy && onClose()}>
            <GlassModalContent size="md">
                <form
                    onSubmit={(event) => {
                        event.preventDefault()
                        event.stopPropagation()
                        if (title.trim() && !actions.busy) void save()
                    }}
                >
                    <GlassModalHeader>
                        <GlassModalTitle>{id ? "Nome e resumo da cena" : "Nova cena"}</GlassModalTitle>
                        <GlassModalDescription>A cena também aparece na linha do tempo.</GlassModalDescription>
                    </GlassModalHeader>
                    <div className="mt-4 space-y-4">
                        <Field id={`${scope}-title`} label="Nome">
                            <Input id={`${scope}-title`} autoFocus value={title} maxLength={PLAN_LIMITS.title} onChange={(event) => setTitle(event.target.value)} />
                        </Field>
                        {id && (
                            <Field id={`${scope}-summary`} label="Resumo">
                                <Textarea id={`${scope}-summary`} rows={4} value={summary} maxLength={PLAN_LIMITS.text} onChange={(event) => setSummary(event.target.value)} />
                            </Field>
                        )}
                    </div>
                    <GlassModalFooter>
                        <Button type="button" variant="ghost" disabled={actions.busy} onClick={onClose}>
                            Cancelar
                        </Button>
                        <Button type="submit" disabled={!title.trim() || actions.busy}>
                            {id ? "Salvar" : "Criar cena"}
                        </Button>
                    </GlassModalFooter>
                </form>
            </GlassModalContent>
        </GlassModal>
    )
}

function PlaceDialog({ block, onClose }: { block: PrepBlockDto; onClose: () => void }) {
    const { dto, actions, show } = useScript()
    const places = [...(block.sceneId && fitsPlace(block.content.kind, false) ? [{ id: null, title: "Fora das cenas" }] : []), ...dto.scenes.flatMap((scene, i) => (scene.id !== block.sceneId && !scene.played ? [{ id: scene.id, title: `${i + 1}. ${scene.title}` }] : []))]
    const take = async (sceneId: string | null) => {
        if ((await actions.block(dto.session.id, block, { type: "move", sceneId, index: blocksIn(dto.blocks, sceneId).length })) !== "saved") return
        onClose()
        show(block.id)
    }
    return (
        <GlassModal open onOpenChange={(open) => !open && !actions.busy && onClose()}>
            <GlassModalContent size="md">
                <GlassModalHeader>
                    <GlassModalTitle>Levar “{blockTitle(block)}” para…</GlassModalTitle>
                    <GlassModalDescription>Ele vai para o fim da cena escolhida.</GlassModalDescription>
                </GlassModalHeader>
                <ul className="mt-4 space-y-1.5">
                    {places.map((place) => (
                        <li key={place.id ?? "session"}>
                            <Button variant="outline" className="h-auto min-h-10 w-full justify-start whitespace-normal text-left" disabled={actions.busy} onClick={() => void take(place.id)}>
                                {place.title}
                            </Button>
                        </li>
                    ))}
                </ul>
            </GlassModalContent>
        </GlassModal>
    )
}

const versionTitle = ({ name, kind }: Pick<PrepVersionDto, "name" | "kind">) => name || PREP_VERSION_LABELS[kind]

/** Versões da sessão inteira ou, com `blockId`, como um trecho estava em cada uma. */
function VersionsDialog({ blockId, onClose }: { blockId: string | null; onClose: () => void }) {
    const { dto, editable, actions } = useScript()
    const list = usePrepVersions(dto.campaignId, dto.session.id)
    const [viewing, setViewing] = useState<number | null>(null)
    const [restoring, setRestoring] = useState(false)
    const [name, setName] = useState("")
    const detail = usePrepVersion(dto.campaignId, dto.session.id, viewing)
    const seen = viewing !== null && detail.data?.version === viewing ? detail.data : undefined
    const now = blockId ? dto.blocks.find((block) => block.id === blockId) : undefined
    const then = blockId ? seen?.script.blocks.find((block) => block.id === blockId) : undefined
    const what = now ? `“${blockTitle(now)}”` : "a sessão"
    const save = async () => {
        if ((await actions.saveVersion(dto.session.id, name.trim())) === "saved") setName("")
    }
    const restore = async () => {
        const result = await actions.restore(dto.session.id, viewing!, blockId)
        setRestoring(false)
        if (result === "saved") onClose()
    }
    return (
        <GlassModal open onOpenChange={(open) => !open && !actions.busy && onClose()}>
            <GlassModalContent size="xl" data-testid="script-versions">
                <GlassModalHeader>
                    <GlassModalTitle>{now ? `Histórico de “${blockTitle(now)}”` : "Versões do roteiro"}</GlassModalTitle>
                    <GlassModalDescription>As cópias automáticas guardam as {PREP_LIMITS.autoVersions} mais recentes. As que você nomeia ficam até {PREP_LIMITS.manualVersions}.</GlassModalDescription>
                </GlassModalHeader>
                {viewing !== null ? (
                    <div className="mt-4 space-y-4">
                        <div className="flex flex-wrap items-center gap-2">
                            <Button size="sm" variant="ghost" onClick={() => setViewing(null)}>
                                <ArrowLeft aria-hidden /> Todas as versões
                            </Button>
                            {seen && <p className="min-w-0 flex-1 text-sm text-white/70">{`${versionTitle(seen)} · ${shortDate(seen.createdAt)}`}</p>}
                            {editable && seen && (!blockId || then) && (
                                <Button size="sm" onClick={() => setRestoring(true)}>
                                    <RotateCcw aria-hidden /> {blockId ? "Restaurar este trecho" : "Restaurar a sessão"}
                                </Button>
                            )}
                        </div>
                        {seen ? (
                            blockId ? (
                                then ? (
                                    <VersionBlock block={then} version={seen} />
                                ) : (
                                    <p className="py-4 text-center text-sm text-white/60">Este trecho não existia nesta versão.</p>
                                )
                            ) : (
                                <VersionScript version={seen} />
                            )
                        ) : detail.isError ? (
                            <ErrorState card size="sm" title="Não foi possível abrir a versão." onRetry={() => void detail.refetch()} isRetrying={detail.isFetching} />
                        ) : (
                            <Loader2 className="mx-auto size-5 animate-spin text-white/50 motion-reduce:animate-none" aria-label="Carregando a versão" />
                        )}
                    </div>
                ) : (
                    <div className="mt-4 space-y-4">
                        {editable && !blockId && (
                            <form
                                className="flex gap-2"
                                onSubmit={(event) => {
                                    event.preventDefault()
                                    event.stopPropagation()
                                    if (name.trim() && !actions.busy) void save()
                                }}
                            >
                                <Input value={name} maxLength={PREP_LIMITS.versionName} aria-label="Nome da versão" placeholder="Antes de mudar o final…" onChange={(event) => setName(event.target.value)} />
                                <Button type="submit" variant="outline" disabled={!name.trim() || actions.busy}>
                                    <Save aria-hidden /> Salvar versão
                                </Button>
                            </form>
                        )}
                        {list.data ? (
                            list.data.length ? (
                                <ul aria-label="Versões guardadas" className="space-y-2">
                                    {list.data.map((version) => (
                                        <li key={version.version} className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-2.5 text-sm">
                                            <History className="size-4 shrink-0 text-white/50" aria-hidden />
                                            <div className="min-w-0 flex-1">
                                                <p className="break-words font-medium text-white">{versionTitle(version)}</p>
                                                <p className="text-xs text-white/60">
                                                    {shortDate(version.createdAt)} · {plural(version.scenes, ["cena", "cenas"])} · {plural(version.blocks, ["trecho", "trechos"])}
                                                </p>
                                            </div>
                                            <Button size="sm" variant="ghost" aria-label={`Ver ${versionTitle(version)} de ${shortDate(version.createdAt)}`} onClick={() => setViewing(version.version)}>
                                                <Eye aria-hidden /> Ver
                                            </Button>
                                        </li>
                                    ))}
                                </ul>
                            ) : (
                                <p className="py-4 text-center text-sm text-white/60">Nenhuma versão guardada ainda.</p>
                            )
                        ) : list.isError ? (
                            <ErrorState card size="sm" title="Não foi possível carregar as versões." onRetry={() => void list.refetch()} isRetrying={list.isFetching} />
                        ) : (
                            <Loader2 className="mx-auto size-5 animate-spin text-white/50 motion-reduce:animate-none" aria-label="Carregando versões" />
                        )}
                    </div>
                )}
                {restoring && seen && (
                    <ConfirmDialog
                        open
                        onOpenChange={setRestoring}
                        title={`Restaurar ${what}?`}
                        description={`${blockId ? "O trecho volta" : "As cenas e os textos desta sessão voltam"} ao que ${blockId ? "era" : "eram"} em ${shortDate(seen.createdAt)}. O de agora fica guardado nas versões. As outras sessões e as cenas já jogadas não mudam.`}
                        confirmLabel="Restaurar"
                        pending={actions.busy}
                        onConfirm={() => void restore()}
                    />
                )}
            </GlassModalContent>
        </GlassModal>
    )
}

function VersionBlock({ block, version }: { block: PrepBlockDto; version: PrepVersionDetailDto }) {
    const { dto } = useScript()
    return (
        <article className="space-y-2 rounded-xl border border-white/10 p-3">
            <BlockHeading kind={block.content.kind} title={block.content.title} />
            <BlockText content={block.content} trace={[]} known={{ campaignId: dto.campaignId, entries: version.entries, catalog: version.catalog, scenes: version.script.scenes }} />
        </article>
    )
}

function VersionScript({ version }: { version: PrepVersionDetailDto }) {
    const { scenes, blocks } = version.script
    const { start, end } = sessionEnds(blocks)
    const groups = [{ id: "start", title: "Começo", blocks: start }, ...scenes.map((scene, i) => ({ id: scene.id, title: `${i + 1}. ${scene.title}`, blocks: blocksIn(blocks, scene.id) })), { id: "end", title: "Fim", blocks: end }]
    return (
        <div className="space-y-4">
            {groups.map((group) =>
                group.blocks.length || scenes.some((scene) => scene.id === group.id) ? (
                    <section key={group.id} aria-label={group.title} className="space-y-2">
                        <h4 className="text-sm font-semibold text-white">{group.title}</h4>
                        {group.blocks.map((block) => (
                            <VersionBlock key={block.id} block={block} version={version} />
                        ))}
                    </section>
                ) : null,
            )}
        </div>
    )
}
