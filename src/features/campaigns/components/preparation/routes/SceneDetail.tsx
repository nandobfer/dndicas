"use client"

import { useId, useState } from "react"
import { Lock, LockOpen, MapPinned, RotateCcw, Save, Trash2, TriangleAlert, Undo2, X } from "lucide-react"
import { GlassSelector } from "@/components/ui/glass-selector"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Field } from "@/components/ui/opex/field"
import { Input } from "@/components/ui/opex/input"
import { Textarea } from "@/components/ui/opex/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { draftKey, type RouteDraft, type SceneText } from "../../../hooks/useRouteDrafts"
import { ROUTE_LABELS, ROUTE_LIMITS as L, ROUTE_MODE_LABELS, SCENE_MODES, type EditableRoute, type SceneMode } from "../../../session-routes/constants"
import { routeExtraSchema } from "../../../session-routes/schema"
import type { RouteExtra, RouteSceneView } from "../../../session-routes/types"
import { EntryPicker, type PickedEntry } from "../../journal/EntryPicker"
import { JournalMentionBadge } from "../../journal/entity/JournalMentionBadge"
import { ClueRescue } from "./ClueRescue"
import { MinutesField, minutesText, Note, RouteModeBadge } from "./routes-ui"
import { longer, shorter, useRoutes } from "./routes-context"

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const resized = (mode: string) => mode === "condense" || mode === "expand"

function Actions({ draft, stale, canSave, onDiscard }: { draft: RouteDraft | undefined; stale: boolean; canSave: boolean; onDiscard: () => void }) {
    const { actions } = useRoutes()
    if (!draft) return null
    return (
        <div className="space-y-2">
            {stale && (
                <p role="alert" className="rounded-lg border border-amber-400/25 bg-amber-500/10 p-2 text-xs text-amber-100">
                    Esta cena mudou enquanto você escrevia. Seu texto continua aqui: salvar troca o que está gravado por ele.
                </p>
            )}
            <div className="flex flex-wrap items-center gap-1.5">
                <span role="status" className="mr-auto text-xs text-amber-200">
                    Texto não salvo
                </span>
                <Button type="button" size="sm" variant="ghost" onClick={onDiscard}>
                    <Undo2 aria-hidden /> Descartar
                </Button>
                <Button type="submit" size="sm" disabled={!canSave || actions.busy}>
                    <Save aria-hidden /> Salvar
                </Button>
            </div>
        </div>
    )
}

/** O que o caminho à vista faz com uma cena: o mestre lê, muda e trava. */
export function SceneDetail({ scene, onClose }: { scene: RouteSceneView; onClose: () => void }) {
    const { dto, route, key } = useRoutes()
    const heading = useId()
    const links = dto.links[scene.id]
    const entries = new Map(dto.entries.map((entry) => [entry.id, entry]))
    const people = (links?.people ?? []).flatMap((id) => entries.get(id) ?? [])
    const issues = route.issues.filter((issue) => issue.sceneId === scene.id && !issue.clueId)
    return (
        <section aria-labelledby={heading} data-testid="route-scene-detail" className="space-y-4 rounded-2xl border border-primary/40 bg-zinc-950 p-4 text-sm text-white/80">
            <header className="flex items-start gap-2">
                <div className="min-w-0 flex-1 space-y-1">
                    <h4 id={heading} className="break-words text-base font-semibold text-white">
                        {scene.title}
                    </h4>
                    <p className="flex flex-wrap items-center gap-2 text-xs text-white/60">
                        {ROUTE_LABELS[key]} <RouteModeBadge mode={scene.mode} /> {minutesText(scene)}
                    </p>
                </div>
                <Button size="icon" variant="ghost" className="size-8 pointer-coarse:size-11" aria-label="Fechar detalhes da cena" onClick={onClose}>
                    <X aria-hidden />
                </Button>
            </header>
            {scene.summary && !scene.extra && <p className="whitespace-pre-line break-words">{scene.summary}</p>}
            {(people.length > 0 || links?.map || links?.image) && (
                <div className="space-y-1.5">
                    <Note>{scene.extra ? "Usa o que a campanha já tem:" : "Os mesmos em todos os caminhos:"}</Note>
                    <ul className="flex flex-wrap items-center gap-1.5">
                        {people.map((entry) => (
                            <li key={entry.id}>
                                <JournalMentionBadge campaignId={dto.campaignId} id={entry.id} kind={entry.kind} label={entry.title} />
                            </li>
                        ))}
                        {[links?.map, links?.image].map(
                            (link, i) =>
                                link && (
                                    <li key={link.id} className="inline-flex items-center gap-1 rounded-full border border-white/15 px-2 py-0.5 text-xs">
                                        <MapPinned className="size-3.5" aria-hidden /> {i ? "Imagem" : "Mapa"}: {link.name}
                                    </li>
                                ),
                        )}
                    </ul>
                </div>
            )}
            {issues.map((issue) => (
                <p key={issue.key} className="flex items-start gap-1.5 text-xs text-amber-100">
                    <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden /> {issue.text}
                </p>
            ))}
            {key === "planned" ? <Note>Este é o próprio roteiro. Para mudar a cena, volte ao roteiro.</Note> : scene.extra ? <ExtraForm key={scene.id} extra={scene.extra} /> : <SceneForm key={`${key}:${scene.id}`} scene={scene} route={key} />}
            <Clues scene={scene} />
        </section>
    )
}

function Clues({ scene }: { scene: RouteSceneView }) {
    const { route, key, editable, actions, sceneOf } = useRoutes()
    if (!scene.moved.length && !scene.lost.length) return null
    return (
        <div className="space-y-3 border-t border-white/10 pt-3">
            {scene.moved.map((clue) => (
                <div key={clue.id} className="flex flex-wrap items-start gap-2">
                    <div className="min-w-0 flex-1 basis-48 space-y-0.5">
                        <p className="break-words text-white">
                            Pista “{clue.title || "Sem nome"}” vem de “{sceneOf(clue.from)?.title ?? "outra cena"}”
                        </p>
                        {clue.text && <p className="whitespace-pre-line break-words text-xs text-white/70">{clue.text}</p>}
                    </div>
                    {editable && key !== "planned" && (
                        <Button size="sm" variant="ghost" disabled={actions.busy} onClick={() => void actions.edit({ type: "clue", route: key, id: clue.id, to: null })}>
                            <RotateCcw aria-hidden /> Devolver
                        </Button>
                    )}
                </div>
            ))}
            {scene.lost.map((clue) => (
                <div key={clue.id} className="space-y-2">
                    <p className="flex items-start gap-1.5 break-words text-amber-100">
                        <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> Neste caminho ninguém descobre “{clue.title || "Sem nome"}”.
                    </p>
                    {/* A que impede o caminho já traz as saídas no topo. */}
                    {!route.issues.some((issue) => issue.clueId === clue.id && issue.level === "block") && <ClueRescue clueId={clue.id} />}
                </div>
            ))}
        </div>
    )
}

function SceneForm({ scene, route }: { scene: RouteSceneView; route: EditableRoute }) {
    const { dto, editable, actions, texts } = useRoutes()
    const id = useId()
    const extended = dto.routes.find((row) => row.key === "planned")?.scenes.find((row) => row.id === scene.id)?.out
    const locked = !editable || scene.fixed === "played"
    if (scene.fixed === "played") return <Note>Já jogada: ela é a mesma em todos os caminhos.</Note>
    if (extended && route !== "extended") return <Note>Só existe no Estendido.</Note>

    const mode = (scene.mode === "new" ? "keep" : scene.mode) satisfies SceneMode
    const saved: SceneText = { minutes: resized(mode) ? scene.minutes : null, how: scene.how, transition: scene.transition }
    const key = draftKey({ sessionId: dto.session.id, route, id: scene.id })
    const found = texts.drafts.get(key)
    const draft = found?.kind === "scene" ? found : undefined
    const value = draft?.value ?? saved
    // A duração segue o estado da cena, que vale na hora: só o texto pode ter mudado por baixo.
    const stale = !!draft?.base && (draft.base.how !== saved.how || draft.base.transition !== saved.transition)
    const write = (next: Partial<SceneText>) => {
        const now = { ...value, ...next }
        if (!stale && same(now, saved)) texts.drop(key)
        else texts.set({ kind: "scene", sessionId: dto.session.id, route, id: scene.id, title: scene.title, value: now, base: draft?.base ?? saved })
    }
    const save = async () => {
        if (!draft) return
        const { minutes, how, transition } = draft.value
        if ((await actions.edit({ type: "scene", route, id: scene.id, mode, minutes: resized(mode) ? minutes : null, how: how.trim(), transition: transition.trim() })) === "saved") texts.saved(draft)
    }
    /** O estado vale na hora, com o texto que já estava salvo: o que ele ainda escreve continua guardado. */
    const change = async (next: SceneMode) => {
        if (next === mode) return
        const minutes = next === "condense" ? shorter(scene.before) : next === "expand" ? longer(scene.before) : null
        const done = await actions.edit({ type: "scene", route, id: scene.id, mode: next, minutes, how: scene.how, transition: scene.transition })
        if (done === "saved" && draft) texts.set({ ...draft, value: { ...draft.value, minutes } })
    }
    return (
        <form
            className="space-y-3"
            onSubmit={(event) => {
                event.preventDefault()
                void save()
            }}
        >
            <div className="flex flex-wrap items-center gap-2">
                <div role="group" aria-label="O que acontece com a cena">
                    <GlassSelector
                        size="sm"
                        value={mode}
                        disabled={locked || actions.busy}
                        layoutId={`mode-${id}`}
                        options={SCENE_MODES.map((option) => ({ value: option, disabled: scene.fixed === "locked" && (option === "skip" || option === "condense"), label: <span className="block py-0.5 text-xs pointer-coarse:py-2">{ROUTE_MODE_LABELS[option]}</span> }))}
                        onChange={(next) => void change(next as SceneMode)}
                    />
                </div>
                {!locked && (
                    <Button type="button" size="sm" variant="ghost" aria-pressed={scene.locked} disabled={actions.busy} title="Travada, propor de novo com a IA não muda esta cena" onClick={() => void actions.edit({ type: "lock", route, id: scene.id, locked: !scene.locked })}>
                        {scene.locked ? <Lock aria-hidden /> : <LockOpen aria-hidden />} {scene.locked ? "Travada" : "Travar"}
                    </Button>
                )}
            </div>
            {scene.fixed === "locked" && <Note>Ela tem um trecho bloqueado no roteiro, então não pode ser pulada nem condensada.</Note>}
            {resized(mode) && (
                <>
                    <MinutesField label="Duração neste caminho, em minutos" value={value.minutes} disabled={locked} onChange={(minutes) => write({ minutes })} />
                    <Field id={`${id}-how`} label={mode === "condense" ? "O que fica e o que sai" : "O que cresce"}>
                        <Textarea id={`${id}-how`} rows={3} maxLength={L.text} readOnly={locked} value={value.how} onChange={(event) => write({ how: event.target.value })} />
                    </Field>
                </>
            )}
            {(mode !== "keep" || value.transition) && (
                <Field id={`${id}-transition`} label={mode === "skip" ? "Como a história passa por cima dela" : "Transição para a cena seguinte"}>
                    <Textarea id={`${id}-transition`} rows={2} maxLength={L.text} readOnly={locked} value={value.transition} onChange={(event) => write({ transition: event.target.value })} />
                </Field>
            )}
            <Actions draft={draft} stale={stale} canSave={!locked} onDiscard={() => texts.drop(key)} />
        </form>
    )
}

const NOWHERE = "inicio"
const NONE = "nenhum"

/** Uma cena que só o Estendido tem. Cita só registros, mapas e imagens que já existem. */
export function ExtraForm({ extra }: { extra: RouteExtra }) {
    const { dto, editable, actions, texts } = useRoutes()
    const id = useId()
    const [names, name] = useState<ReadonlyMap<string, PickedEntry>>(new Map())
    const [removing, remove] = useState(false)
    const [error, fail] = useState<string | null>(null)
    const route = "extended" as const
    const key = draftKey({ sessionId: dto.session.id, route, id: extra.id })
    const found = texts.drafts.get(key)
    const draft = found?.kind === "extra" ? found : undefined
    const value = draft?.value ?? extra
    // A cena ainda não salva só existe no rascunho: não há o que comparar.
    const stale = !!draft?.base && !same({ ...draft.base, locked: false }, { ...extra, locked: false })
    const write = (next: Partial<RouteExtra>) => {
        fail(null)
        const now = { ...value, ...next }
        if (draft?.base !== null && !stale && same(now, extra)) texts.drop(key)
        else texts.set({ kind: "extra", sessionId: dto.session.id, route, id: extra.id, title: now.title || "Nova cena", value: now, base: draft ? draft.base : extra })
    }
    const save = async () => {
        if (!draft) return
        const parsed = routeExtraSchema.safeParse({ ...draft.value, locked: extra.locked })
        if (!parsed.success) return fail(parsed.error.issues[0]?.path[0] === "title" ? "Dê um nome à cena." : "Confira os campos da cena.")
        if ((await actions.edit({ type: "extra", route, extra: parsed.data })) === "saved") texts.saved(draft)
    }
    const entries = new Map<string, PickedEntry>([...dto.entries.map((entry): [string, PickedEntry] => [entry.id, entry]), ...names])
    const scenes = dto.routes.find((row) => row.key === "planned")!.scenes
    const choose = (label: string, chosen: string | null, rows: readonly { id: string; name: string }[], empty: string, onPick: (id: string | null) => void) => (
        <Select disabled={!editable} value={chosen ?? NONE} onValueChange={(next) => onPick(next === NONE ? null : next)}>
            <SelectTrigger aria-label={label}>
                <SelectValue />
            </SelectTrigger>
            <SelectContent>
                <SelectItem value={NONE}>{empty}</SelectItem>
                {rows.map((row) => (
                    <SelectItem key={row.id} value={row.id}>
                        {row.name}
                    </SelectItem>
                ))}
            </SelectContent>
        </Select>
    )
    return (
        <form
            className="space-y-3"
            onSubmit={(event) => {
                event.preventDefault()
                void save()
            }}
        >
            <Note>Entra no plano como cena opcional quando você usar o Estendido.</Note>
            <Field id={`${id}-title`} label="Nome da cena" error={error ?? undefined}>
                <Input id={`${id}-title`} maxLength={L.title} readOnly={!editable} value={value.title} onChange={(event) => write({ title: event.target.value })} />
            </Field>
            <Field id={`${id}-summary`} label="Resumo">
                <Textarea id={`${id}-summary`} rows={2} maxLength={L.summary} readOnly={!editable} value={value.summary} onChange={(event) => write({ summary: event.target.value })} />
            </Field>
            <Field id={`${id}-text`} label="Como ela se desenrola">
                <Textarea id={`${id}-text`} rows={4} maxLength={L.text} readOnly={!editable} value={value.text} onChange={(event) => write({ text: event.target.value })} />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
                <MinutesField label="Duração em minutos" value={value.minutes} disabled={!editable} onChange={(minutes) => write({ minutes })} />
                <div className="space-y-1.5">
                    <p className="text-xs font-semibold">Vem depois de</p>
                    <Select disabled={!editable} value={value.after ?? NOWHERE} onValueChange={(next) => write({ after: next === NOWHERE ? null : next })}>
                        <SelectTrigger aria-label="Vem depois de">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value={NOWHERE}>Começo da sessão</SelectItem>
                            {scenes.map((scene) => (
                                <SelectItem key={scene.id} value={scene.id}>
                                    {scene.title}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </div>
                {choose("Mapa da cena", value.sceneId, dto.maps, "Sem mapa", (sceneId) => write({ sceneId }))}
                {choose("Imagem da cena", value.imageId, dto.images, "Sem imagem", (imageId) => write({ imageId }))}
            </div>
            <div className="space-y-1.5">
                <p className="text-xs font-semibold">Quem participa</p>
                {value.involved.length > 0 && (
                    <ul className="flex flex-wrap gap-1.5">
                        {value.involved.map((entry) => (
                            <li key={entry} className="inline-flex items-center gap-1">
                                <JournalMentionBadge campaignId={dto.campaignId} id={entry} kind={entries.get(entry)?.kind ?? null} label={entries.get(entry)?.title ?? "Registro"} />
                                {editable && (
                                    <button type="button" className="rounded-full p-1 text-white/60 hover:bg-white/10 hover:text-white pointer-coarse:p-3" aria-label={`Tirar ${entries.get(entry)?.title ?? "registro"}`} onClick={() => write({ involved: value.involved.filter((other) => other !== entry) })}>
                                        <X className="size-3" aria-hidden />
                                    </button>
                                )}
                            </li>
                        ))}
                    </ul>
                )}
                {editable && value.involved.length < L.involved && (
                    <EntryPicker
                        campaignId={dto.campaignId}
                        value={null}
                        exclude={value.involved}
                        placeholder="Busque quem já existe na campanha…"
                        onChange={(entry) => {
                            if (!entry) return
                            name((before) => new Map(before).set(entry.id, entry))
                            write({ involved: [...value.involved, entry.id] })
                        }}
                    />
                )}
            </div>
            <Actions draft={draft} stale={stale} canSave={editable} onDiscard={() => texts.drop(key)} />
            {editable && draft?.base !== null && (
                <div className="flex flex-wrap gap-1.5">
                    <Button type="button" size="sm" variant="ghost" aria-pressed={extra.locked} disabled={actions.busy} title="Travada, propor de novo com a IA não muda esta cena" onClick={() => void actions.edit({ type: "lock", route, id: extra.id, locked: !extra.locked })}>
                        {extra.locked ? <Lock aria-hidden /> : <LockOpen aria-hidden />} {extra.locked ? "Travada" : "Travar"}
                    </Button>
                    <Button type="button" size="sm" variant="ghost" className="text-red-300 hover:text-red-200" disabled={actions.busy} onClick={() => remove(true)}>
                        <Trash2 aria-hidden /> Remover do caminho
                    </Button>
                </div>
            )}
            <ConfirmDialog
                open={removing}
                onOpenChange={remove}
                title="Remover esta cena do Estendido?"
                description={`“${extra.title}” só existe neste caminho e não pode ser recuperada depois.`}
                confirmLabel="Remover"
                variant="destructive"
                pending={actions.busy}
                onConfirm={async () => {
                    if ((await actions.edit({ type: "extra-remove", route, id: extra.id })) === "saved") texts.drop(key)
                    remove(false)
                }}
            />
        </form>
    )
}
