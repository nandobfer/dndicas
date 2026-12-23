import { useEffect, useId, useState } from "react"
import { Crosshair } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { Label } from "@/components/ui/opex/label"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Checkbox } from "@/core/ui/checkbox"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { apiErrorMessage } from "@/lib/api"
import {
    DIRECTION_LABELS,
    DIRECTIONS,
    MODE_LABELS,
    MODES,
    PASSAGE_KINDS,
    PASSAGE_LABELS,
    passageInput,
    type Passage,
    type PassageInput,
    type Place,
} from "../../floors/schema"
import { drawPassage } from "../../floors/view"
import type { Point } from "../../maps/geometry"
import type { Scene } from "../../scenes/schema"
import type { Control } from "../maps/MapViewport"
import { SceneViewport } from "../maps/SceneViewport"

type End = { sceneId: string; point?: Point }
type Draft = Omit<PassageInput, "a" | "b"> & { a: End; b: End }
const options = <T extends string>(values: readonly T[], labels: Record<T, string>) => values.map((value) => ({ value, label: labels[value] }))
const endOf = ({ sceneId, x, y }: PassageInput["a"]): End => ({ sceneId, point: { x, y } })
const help: Record<PassageInput["mode"], string> = {
    free: "O jogador atravessa quando chega perto.",
    request: "O jogador pede e você libera.",
    master: "Só você leva alguém por aqui. Os jogadores não veem a marcação.",
}

/** Ponta da passagem: o andar e o lugar dela no mapa. Um toque marca; arrastar continua movendo o mapa. */
function EndField({
    title,
    place,
    scenes,
    end,
    other,
    draft,
    set,
}: {
    title: string
    place: Place
    scenes: Scene[]
    end: End
    other: string
    draft: Pick<Draft, "kind" | "name" | "locked" | "secret">
    set: (end: End) => void
}) {
    const [control, attach] = useState<Control | null>(null),
        scene = scenes.find((s) => s.id === end.sceneId),
        { point, sceneId } = end,
        { kind, name, locked, secret } = draft
    useEffect(() => {
        if (!control || !point) return
        return control.register("tools", (ctx, f) => drawPassage(ctx, { ...point, kind, name, locked, secret }, f, true))
    }, [control, point, kind, name, locked, secret])
    const width = scene?.width ?? 0,
        height = scene?.height ?? 0
    useEffect(() => {
        if (!control) return
        const el = control.element()
        let from: { x: number; y: number; id: number } | undefined
        const down = (e: PointerEvent) => {
            // Segundo dedo é pinça, não marcação.
            from = e.isPrimary && e.button === 0 ? { x: e.clientX, y: e.clientY, id: e.pointerId } : undefined
        }
        const up = (e: PointerEvent) => {
            const start = from
            from = undefined
            if (!start || start.id !== e.pointerId || Math.hypot(e.clientX - start.x, e.clientY - start.y) > 6) return
            const at = control.toWorldClient(e.clientX, e.clientY)
            if (at.x >= 0 && at.y >= 0 && at.x <= width && at.y <= height) set({ sceneId, point: at })
        }
        el.addEventListener("pointerdown", down)
        el.addEventListener("pointerup", up)
        return () => {
            el.removeEventListener("pointerdown", down)
            el.removeEventListener("pointerup", up)
        }
    }, [control, sceneId, width, height, set])
    return (
        <fieldset className="min-w-0 space-y-2 rounded-xl border border-white/15 p-3">
            <legend className="px-1 text-sm font-semibold">{title}</legend>
            <Select value={sceneId} onValueChange={(next) => set({ sceneId: next })}>
                <SelectTrigger aria-label={`Andar da ${title.toLowerCase()}`}>
                    <SelectValue placeholder="Escolha o andar" />
                </SelectTrigger>
                <SelectContent>
                    {place.floors.map((f) => (
                        <SelectItem key={f.sceneId} value={f.sceneId} disabled={f.sceneId === other}>
                            {f.name}
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>
            {scene && (
                <>
                    <div className="flex h-64">
                        <SceneViewport key={scene.id} map={scene} onControl={attach} />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className={`text-xs ${point ? "text-muted-foreground" : "text-amber-300"}`}>
                            {point ? "Marcada. Toque em outro ponto para mudar." : "Toque no mapa para marcar o ponto."}
                        </p>
                        <Button
                            size="sm"
                            variant="ghost"
                            disabled={!control}
                            onClick={() => {
                                const box = control!.element().getBoundingClientRect(),
                                    at = control!.toWorldClient(box.left + box.width / 2, box.top + box.height / 2)
                                set({ sceneId, point: { x: Math.min(width, Math.max(0, at.x)), y: Math.min(height, Math.max(0, at.y)) } })
                            }}
                        >
                            <Crosshair />
                            Marcar o centro da tela
                        </Button>
                    </div>
                </>
            )}
        </fieldset>
    )
}

export function PassageForm({
    place,
    scenes,
    initial,
    busy,
    onDirty,
    cancel,
    save,
}: {
    place: Place
    scenes: Scene[]
    initial?: Passage
    busy: boolean
    onDirty: (dirty: boolean) => void
    cancel: () => void
    save: (input: PassageInput) => Promise<void>
}) {
    const nameId = useId()
    const [draft, change] = useState<Draft>(() =>
            initial
                ? {
                      kind: initial.kind,
                      name: initial.name,
                      mode: initial.mode,
                      direction: initial.direction,
                      locked: initial.locked,
                      secret: initial.secret,
                      a: endOf(initial.a),
                      b: endOf(initial.b),
                  }
                : {
                      kind: "stairs",
                      name: PASSAGE_LABELS.stairs,
                      mode: "free",
                      direction: "both",
                      locked: false,
                      secret: false,
                      a: { sceneId: place.floors[0].sceneId },
                      b: { sceneId: place.floors[1].sceneId },
                  },
        ),
        [error, fail] = useState("")
    // Funções estáveis: a marcação no mapa reage a elas.
    const [setters] = useState(() => {
        const set = (patch: Partial<Draft>) => {
            change((d) => ({ ...d, ...patch }))
            onDirty(true)
        }
        return { set, a: (a: End) => set({ a }), b: (b: End) => set({ b }) }
    })
    const { set } = setters
    const flat = (end: End) => ({ sceneId: end.sceneId, x: end.point?.x, y: end.point?.y }),
        parsed = passageInput.safeParse({ ...draft, a: flat(draft.a), b: flat(draft.b) })
    return (
        <form
            className="space-y-4"
            onSubmit={async (e) => {
                e.preventDefault()
                if (!parsed.success || busy) return
                fail("")
                try {
                    await save(parsed.data)
                } catch (failure) {
                    fail(apiErrorMessage(failure, "Não foi possível salvar a passagem. Tente novamente."))
                }
            }}
        >
            <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                    <Label>Tipo</Label>
                    <Select
                        value={draft.kind}
                        disabled={busy}
                        onValueChange={(v) => {
                            const kind = v as Draft["kind"]
                            // O nome sugerido acompanha o tipo até o mestre escrever o dele.
                            set({ kind, ...(draft.name === PASSAGE_LABELS[draft.kind] ? { name: PASSAGE_LABELS[kind] } : {}) })
                        }}
                    >
                        <SelectTrigger aria-label="Tipo da passagem">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            {PASSAGE_KINDS.map((k) => (
                                <SelectItem key={k} value={k}>
                                    {PASSAGE_LABELS[k]}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </div>
                <div className="space-y-1">
                    <Label htmlFor={nameId}>Nome</Label>
                    <Input id={nameId} maxLength={80} value={draft.name} disabled={busy} onChange={(e) => set({ name: e.target.value })} />
                </div>
            </div>
            <div className="space-y-1">
                <OptionTabs aria-label="Quem pode usar" options={options(MODES, MODE_LABELS)} value={draft.mode} disabled={busy} onChange={(mode) => set({ mode })} />
                <p className="text-xs text-muted-foreground">{help[draft.mode]}</p>
            </div>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
                <OptionTabs
                    aria-label="Direção"
                    options={options(DIRECTIONS, DIRECTION_LABELS)}
                    value={draft.direction}
                    disabled={busy}
                    onChange={(direction) => set({ direction })}
                />
                <label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm">
                    <Checkbox aria-label="Trancada" checked={draft.locked} disabled={busy} onCheckedChange={(locked) => set({ locked })} />
                    Trancada
                </label>
                <label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm">
                    <Checkbox aria-label="Secreta" checked={draft.secret} disabled={busy} onCheckedChange={(secret) => set({ secret })} />
                    Secreta, só você vê
                </label>
            </div>
            <div className="grid gap-3 md:grid-cols-2">
                <EndField title="Saída" place={place} scenes={scenes} end={draft.a} other={draft.b.sceneId} draft={draft} set={setters.a} />
                <EndField title="Chegada" place={place} scenes={scenes} end={draft.b} other={draft.a.sceneId} draft={draft} set={setters.b} />
            </div>
            {error && (
                <p role="alert" className="text-sm text-rose-300">
                    {error}
                </p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
                <Button type="button" variant="ghost" disabled={busy} onClick={cancel}>
                    Cancelar
                </Button>
                <Button type="submit" disabled={busy || !parsed.success}>
                    Salvar passagem
                </Button>
            </div>
        </form>
    )
}
