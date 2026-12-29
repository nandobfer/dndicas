import { useContext, useImperativeHandle, useState } from "react"
import { isAxiosError } from "axios"
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Input } from "@/components/ui/opex/input"
import { Label } from "@/components/ui/opex/label"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { apiErrorMessage } from "@/lib/api"
import {
    DIRECTION_LABELS,
    FLOOR_LIMIT,
    MODE_LABELS,
    PASSAGE_LABELS,
    placeInput,
    type Passage,
    type Place,
    type PlaceInput,
} from "../../floors/schema"
import type { CampaignPlaces } from "../../hooks/useCampaignPlaces"
import type { Scene } from "../../scenes/schema"
import { PreparationCloseGuard, PreparationWindow } from "../table/PreparationWindow"
import { UnitField } from "../window"
import { PassageForm } from "./PassageForm"
import { useUpdateHold } from "@/features/desktop/update-activity"

const units = [
    { value: "m", label: "Metros" },
    { value: "ft", label: "Pés" },
] as const
const draftOf = (place?: Place): PlaceInput => ({
    name: place?.name ?? "",
    unit: place?.unit ?? "m",
    floors: place?.floors ?? [],
})
/** Lugar da campanha: os andares, em ordem de baixo para cima, e as passagens entre eles. */
export function PlaceEditorWindow({
    id: initial,
    places,
    scenes,
    published,
    locked,
    visible,
    close,
}: {
    id?: string
    places: CampaignPlaces
    scenes: Scene[]
    published: string[]
    locked: boolean
    visible: boolean
    close: () => void
}) {
    const [id, created] = useState(initial),
        place = places.items.find((p) => p.id === id),
        [base, rebase] = useState(place),
        [draft, change] = useState(() => draftOf(place)),
        [tab, select] = useState<"floors" | "passages">("floors"),
        [passage, open] = useState<{ value?: Passage }>(),
        [removing, remove] = useState<Passage>(),
        [passageDirty, mark] = useState(false),
        [discard, ask] = useState<() => void>(),
        [error, fail] = useState(""),
        [conflict, block] = useState(false)
    const dirty = JSON.stringify(draft) !== JSON.stringify(draftOf(base)),
        busy = places.busy,
        valid = placeInput.safeParse(draft).success,
        live = !!base && base.floors.length > 1 && base.floors.every((f) => published.includes(f.sceneId))
    useUpdateHold("map", dirty || passageDirty || busy)
    function requestClose(finish: () => void) {
        if (busy) return
        if (dirty || passageDirty) ask(() => finish)
        else finish()
    }
    const parentGuard = useContext(PreparationCloseGuard)
    useImperativeHandle(parentGuard, () => requestClose)
    const setFloor = (i: number, patch: Partial<PlaceInput["floors"][number]>) =>
        change((d) => ({ ...d, floors: d.floors.map((f, at) => (at === i ? { ...f, ...patch } : f)) }))
    const move = (i: number, by: number) =>
        change((d) => {
            const floors = [...d.floors]
            floors.splice(i + by, 0, ...floors.splice(i, 1))
            return { ...d, floors }
        })
    const taken = (sceneId: string) => places.items.find((p) => p.id !== id && p.floors.some((f) => f.sceneId === sceneId)),
        free = scenes.filter((s) => !draft.floors.some((f) => f.sceneId === s.id) && !taken(s.id))
    function adopt(next: Place | null | undefined) {
        if (!next) return
        created(next.id)
        rebase(next)
        change(draftOf(next))
        block(false)
        fail("")
    }
    async function persist() {
        fail("")
        try {
            adopt((await places.save({ kind: "place", target: base, input: draft })).place)
        } catch (e) {
            block(isAxiosError(e) && e.response?.status === 409)
            fail(apiErrorMessage(e, "Não foi possível salvar o lugar. Tente novamente."))
        }
    }
    return (
        <PreparationWindow editor hidden={!visible} title={`Lugar: ${draft.name || "Novo"}`} close={() => requestClose(close)}>
            <div className="flex min-h-full flex-col gap-4 p-1">
                {base && (
                    <OptionTabs
                        aria-label="Parte do lugar"
                        options={[
                            { value: "floors", label: "Andares" },
                            {
                                value: "passages",
                                label: "Passagens",
                                disabled: dirty || base.floors.length < 2,
                            },
                        ]}
                        value={tab}
                        disabled={busy || passageDirty}
                        onChange={(next) => {
                            select(next)
                            open(undefined)
                            fail("")
                        }}
                    />
                )}
                {base && (dirty || base.floors.length < 2) && (
                    <p className="text-xs text-muted-foreground">
                        {dirty ? "Salve os andares para editar as passagens." : "Inclua dois andares ou mais para criar passagens."}
                    </p>
                )}
                {live && (
                    <p className="rounded-xl border border-sky-400/30 bg-sky-500/10 p-3 text-sm">
                        {tab === "passages"
                            ? "Este lugar está na mesa: uma passagem salva vale na hora."
                            : "Este lugar está na mesa: nome, ordem e altura dos andares valem ao salvar. Um andar novo só entra quando você o ativar em Cenas."}
                    </p>
                )}
                {tab === "floors" ? (
                    <>
                        <div className="flex flex-wrap items-end gap-3">
                            <div className="min-w-48 flex-1 space-y-1">
                                <Label htmlFor="place-name">Nome do lugar</Label>
                                <Input
                                    id="place-name"
                                    placeholder="Ex.: Torre do mago"
                                    maxLength={80}
                                    value={draft.name}
                                    disabled={busy}
                                    onChange={(e) => change({ ...draft, name: e.target.value })}
                                />
                            </div>
                            <OptionTabs aria-label="Unidade da elevação" options={units} value={draft.unit} disabled={busy} onChange={(unit) => change({ ...draft, unit })} />
                        </div>
                        <ol aria-label="Andares, de baixo para cima" className="space-y-2">
                            {draft.floors.map((f, i) => {
                                const scene = scenes.find((s) => s.id === f.sceneId)
                                return (
                                    <li key={f.sceneId} className="flex flex-wrap items-end gap-3 rounded-xl border border-white/15 bg-black/20 p-3">
                                        {scene && (
                                            // eslint-disable-next-line @next/next/no-img-element -- miniatura autenticada
                                            <img src={scene.thumbnail} alt="" className="h-14 w-20 shrink-0 rounded object-contain" />
                                        )}
                                        <div className="min-w-40 flex-1 space-y-1">
                                            <Label htmlFor={`floor-${f.sceneId}`} className="text-xs font-semibold">
                                                Nome do andar · {scene?.name ?? "Cena indisponível"}
                                            </Label>
                                            <Input
                                                id={`floor-${f.sceneId}`}
                                                value={f.name}
                                                maxLength={80}
                                                disabled={busy}
                                                onChange={(e) => setFloor(i, { name: e.target.value })}
                                            />
                                        </div>
                                        <div className="w-32">
                                            <UnitField
                                                label="Elevação"
                                                unit={draft.unit === "ft" ? "pés" : "m"}
                                                value={f.elevation}
                                                set={(elevation) => setFloor(i, { elevation })}
                                                error={Number.isNaN(f.elevation) ? "Informe um número." : undefined}
                                            />
                                        </div>
                                        <div className="flex">
                                            <Button size="sm" variant="ghost" aria-label={`Subir ${f.name}`} disabled={busy || i === draft.floors.length - 1} onClick={() => move(i, 1)}>
                                                <ArrowUp />
                                            </Button>
                                            <Button size="sm" variant="ghost" aria-label={`Descer ${f.name}`} disabled={busy || !i} onClick={() => move(i, -1)}>
                                                <ArrowDown />
                                            </Button>
                                            <Button
                                                size="sm"
                                                variant="ghost"
                                                aria-label={`Retirar ${f.name}`}
                                                disabled={busy}
                                                onClick={() => change({ ...draft, floors: draft.floors.filter((x) => x.sceneId !== f.sceneId) })}
                                            >
                                                <Trash2 />
                                            </Button>
                                        </div>
                                    </li>
                                )
                            })}
                        </ol>
                        {!draft.floors.length && <p className="text-sm text-muted-foreground">Escolha as cenas que são andares deste lugar, começando pela mais baixa.</p>}
                        {draft.floors.length < FLOOR_LIMIT && !!free.length && (
                            <Select
                                value=""
                                disabled={busy}
                                onValueChange={(sceneId) => {
                                    const scene = scenes.find((s) => s.id === sceneId)!,
                                        last = draft.floors.at(-1)
                                    change({
                                        ...draft,
                                        floors: [
                                            ...draft.floors,
                                            { sceneId, name: scene.name.slice(0, 80), elevation: last ? (last.elevation || 0) + (draft.unit === "ft" ? 10 : 3) : 0 },
                                        ],
                                    })
                                }}
                            >
                                <SelectTrigger aria-label="Incluir andar">
                                    <SelectValue placeholder="Incluir uma cena como andar" />
                                </SelectTrigger>
                                <SelectContent>
                                    {free.map((s) => (
                                        <SelectItem key={s.id} value={s.id}>
                                            {s.name}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        )}
                        {scenes.some((s) => taken(s.id)) && (
                            <p className="text-xs text-muted-foreground">Cenas que já são andares de outro lugar não aparecem na lista.</p>
                        )}
                        <div className="mt-auto flex flex-wrap justify-end gap-2">
                            <Button variant="ghost" disabled={busy} onClick={() => requestClose(close)}>
                                Fechar
                            </Button>
                            <Button disabled={locked || busy || !dirty || !valid || conflict} onClick={() => void persist()}>
                                {base ? "Salvar andares" : "Criar lugar"}
                            </Button>
                        </div>
                    </>
                ) : passage && base ? (
                    <PassageForm
                        key={passage.value?.id ?? "new"}
                        place={base}
                        scenes={scenes}
                        initial={passage.value}
                        busy={busy || locked}
                        onDirty={mark}
                        cancel={() => {
                            mark(false)
                            open(undefined)
                        }}
                        save={async (input) => {
                            const { place: next } = await places.save({ kind: "passage", place: base.id, target: passage.value, input })
                            mark(false)
                            open(undefined)
                            adopt(next)
                        }}
                    />
                ) : (
                    base && (
                        <>
                            <ul aria-label="Passagens" className="space-y-2">
                                {base.passages.map((p) => {
                                    const name = (sceneId: string) => base.floors.find((f) => f.sceneId === sceneId)?.name ?? "Andar"
                                    return (
                                        <li key={p.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-white/15 bg-black/20 p-3 text-sm">
                                            <div className="min-w-40 flex-1">
                                                <strong className="block break-words">{p.name}</strong>
                                                <span className="text-muted-foreground">
                                                    {[
                                                        PASSAGE_LABELS[p.kind],
                                                        `${name(p.a.sceneId)} ${p.direction === "both" ? "↔" : "→"} ${name(p.b.sceneId)}`,
                                                        MODE_LABELS[p.mode],
                                                        p.direction === "forward" && DIRECTION_LABELS.forward,
                                                        p.locked && "Trancada",
                                                        p.secret && "Secreta",
                                                    ]
                                                        .filter(Boolean)
                                                        .join(" · ")}
                                                </span>
                                            </div>
                                            <Button size="sm" variant="secondary" disabled={busy || locked} onClick={() => open({ value: p })}>
                                                Editar
                                            </Button>
                                            <Button size="sm" variant="ghost" aria-label={`Excluir ${p.name}`} disabled={busy || locked} onClick={() => remove(p)}>
                                                <Trash2 />
                                            </Button>
                                        </li>
                                    )
                                })}
                            </ul>
                            {!base.passages.length && <p className="text-sm text-muted-foreground">Marque onde ficam as escadas e os portais que ligam os andares.</p>}
                            <Button className="self-start" disabled={busy || locked} onClick={() => open({})}>
                                <Plus />
                                Nova passagem
                            </Button>
                        </>
                    )
                )}
                {error && (
                    <p role="alert" className="text-sm text-rose-300">
                        {error}
                    </p>
                )}
                {conflict && place && place.revision !== base?.revision && (
                    <Button variant="secondary" className="self-start" onClick={() => adopt(place)}>
                        Usar a versão atual e descartar o rascunho
                    </Button>
                )}
            </div>
            {removing && base && (
                <ConfirmDialog
                    open
                    onOpenChange={() => remove(undefined)}
                    title={`Excluir ${removing.name}?`}
                    description="Os andares deixam de ser ligados por ela."
                    confirmLabel="Excluir passagem"
                    variant="destructive"
                    pending={busy}
                    onConfirm={async () => {
                        try {
                            adopt((await places.save({ kind: "passage", place: base.id, target: removing })).place)
                        } catch (e) {
                            fail(apiErrorMessage(e, "Não foi possível excluir a passagem."))
                        }
                        remove(undefined)
                    }}
                />
            )}
            <ConfirmDialog
                open={!!discard}
                onOpenChange={() => ask(undefined)}
                title="Descartar alterações do lugar?"
                confirmLabel="Descartar"
                variant="destructive"
                onConfirm={() => discard?.()}
            />
        </PreparationWindow>
    )
}
