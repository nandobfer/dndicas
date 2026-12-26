"use client"

import { useId } from "react"
import { ArrowRight, FoldVertical, Loader2, Sparkles } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Field } from "@/components/ui/opex/field"
import { Textarea } from "@/components/ui/opex/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { draftKey } from "../../../hooks/useRouteDrafts"
import { CLUE_LOCKED, ROUTE_LIMITS } from "../../../session-routes/constants"
import type { RouteClue } from "../../../session-routes/types"
import { shorter, useRoutes } from "./routes-context"

/** Saídas para uma pista que o caminho perdeu: levá-la para outra cena, condensar em vez de pular ou pedir ideias à IA (DND-175). */
export function ClueRescue({ clueId }: { clueId: string }) {
    const { dto, route, key, editable, actions, texts, sceneOf } = useRoutes()
    const field = useId()
    const options = route.alternatives[clueId]
    if (!editable || !options || key === "planned" || !route.run) return null
    const { run } = route
    const clue = route.scenes.flatMap((scene) => [...scene.lost, ...scene.moved]).find((row) => row.id === clueId)
    const id = draftKey({ sessionId: dto.session.id, route: key, id: clueId })
    const draft = texts.drafts.get(id)
    const value = draft?.kind === "clue" ? draft.value : { sceneId: null, text: clue?.text ?? "" }
    const nameOf = (sceneId: string) => sceneOf(sceneId)?.title ?? "outra cena"
    const open = [...options.source.map((row) => ({ id: row.sceneId, title: nameOf(row.sceneId) })), ...options.scenes]
    const take = async ({ sceneId, text, source }: Omit<RouteClue, "id">) => {
        if ((await actions.edit({ type: "clue", route: key, id: clueId, to: { sceneId, text, source } })) === "saved") texts.drop(id)
    }
    const write = (next: Partial<typeof value>) => texts.set({ kind: "clue", sessionId: dto.session.id, route: key, id: clueId, title: clue?.title || "Pista", value: { ...value, ...next }, base: null })
    const condensed = options.condense && sceneOf(options.condense.id)
    const suggested = !options.locked && run.options?.clueId === clueId ? run.options.rows : []
    const busy = actions.busy || run.running === "route"
    return (
        <div className="space-y-2" role="group" aria-label={`Saídas para “${clue?.title || "a pista"}”`}>
            {[...options.source.map((row) => ({ row, ai: false })), ...suggested.map((row) => ({ row, ai: true }))].map(({ row, ai }, i) => (
                <div key={`${row.sceneId}:${i}`} className="flex flex-wrap items-center gap-2 rounded-lg border border-white/10 p-2">
                    <p className="min-w-0 flex-1 basis-48 break-words text-xs text-white/75">
                        {row.text || "A mesma forma de descobrir."} <span className="text-white/50">{ai ? "Sugestão da IA." : "A mesma fonte já aparece nesta cena."}</span>
                    </p>
                    <Button size="sm" variant="outline" className="h-auto min-h-8 whitespace-normal" disabled={busy} onClick={() => void take({ ...row, text: row.text || value.text || clue?.title || "Pista" })}>
                        <ArrowRight aria-hidden /> Levar para “{nameOf(row.sceneId)}”
                    </Button>
                </div>
            ))}
            {options.locked && <p className="text-xs text-white/70">{CLUE_LOCKED}</p>}
            <div className="flex flex-wrap gap-1.5">
                {condensed && (
                    <Button size="sm" variant="outline" className="h-auto min-h-8 whitespace-normal" disabled={busy || condensed.fixed !== null} onClick={() => void actions.edit({ type: "scene", route: key, id: condensed.id, mode: "condense", minutes: shorter(condensed.before), how: condensed.how, transition: condensed.transition })}>
                        <FoldVertical aria-hidden /> Condensar “{condensed.title}” em vez de pular
                    </Button>
                )}
                {dto.ai.available && !options.locked && (
                    <Button size="sm" variant="ghost" disabled={busy || run.running !== null} onClick={() => void actions.clueOptions(key, clueId)}>
                        {run.running === "clue" && run.clueId === clueId ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Sparkles aria-hidden />} {run.running === "clue" && run.clueId === clueId ? "Procurando outras formas…" : "Pedir outras formas à IA"}
                    </Button>
                )}
                {run.running === "clue" && run.clueId === clueId && run.operation && (
                    <Button size="sm" variant="ghost" onClick={() => void actions.stop(run.operation!)}>
                        Parar
                    </Button>
                )}
            </div>
            {run.failure?.clueId === clueId && (
                <p role="alert" className="text-xs text-amber-200">
                    {run.failure.text}
                </p>
            )}
            {open.length > 0 && (
                <details open={draft ? true : undefined}>
                    <summary className="cursor-pointer rounded text-xs text-white/70 outline-none hover:text-white focus-visible:ring-2 focus-visible:ring-primary/60 pointer-coarse:py-2">Escolher outra cena</summary>
                    <div className="space-y-2 pt-2">
                        <Select value={value.sceneId ?? ""} onValueChange={(sceneId) => write({ sceneId })}>
                            <SelectTrigger aria-label="Cena que recebe a pista">
                                <SelectValue placeholder="Escolha a cena" />
                            </SelectTrigger>
                            <SelectContent>
                                {open.map((scene) => (
                                    <SelectItem key={scene.id} value={scene.id}>
                                        {scene.title}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                        <Field id={field} label="Como ela é descoberta lá">
                            <Textarea id={field} rows={2} maxLength={ROUTE_LIMITS.text} value={value.text} onChange={(event) => write({ text: event.target.value })} />
                        </Field>
                        <Button size="sm" disabled={busy || !open.some((scene) => scene.id === value.sceneId) || !value.text.trim()} onClick={() => void take({ sceneId: value.sceneId!, text: value.text.trim(), source: null })}>
                            Levar a pista
                        </Button>
                    </div>
                </details>
            )}
        </div>
    )
}
