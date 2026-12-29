import { useLayoutEffect, useRef, type RefObject } from "react"
import { toast } from "sonner"
import type { Control } from "../components/maps/MapViewport"
import { tokenTool, type Actions } from "../tokens/interaction"
import { boxOf, fixed, prepared, type Description, type Trace } from "../maps/invalidation"
import type { Frame } from "../maps/renderer"
import { imagePool } from "../tokens/animation"
import { drawAffected, drawGestureHint, drawGroupMember, drawSelection, drawToken, inView, selectionBox, tokenBox } from "../tokens/renderer"
import { mark, stage } from "../engine/frame-profiler"
import { DrawnTokens } from "../tokens/reconciliation"
import type { View } from "../tokens/schema"
import type { Preview } from "../server/token-realtime"
import { useRoom, interpolate } from "../table/realtime/session"
import { visible } from "../tokens/permissions"
import { drawVisual, visualBox } from "../tools/renderer"
import { initialOptions } from "../tools/measurements"
import { useMeasureEngine } from "./useTableEngine"
export function useTokenInteraction(control: Control | null, actions: Actions, frames: Preview[], vision?: RefObject<{ conceals?: (t: View, provisional: boolean) => boolean } | null>) {
    const connected = useRoom(),
        room = actions.draft ? null : connected,
        engine = useMeasureEngine()
    const latest = useRef({ actions, frames }),
        active = useRef<ReturnType<typeof tokenTool> | null>(null)
    const positions = useRef<((() => readonly View[]) & { gesturing?: () => boolean }) | null>(null)
    useLayoutEffect(() => {
        latest.current = { actions, frames }
        // Um salvamento só interrompe quem usa os tokens: o traço de outra ferramenta e a câmera de Mover continuam.
        const affected = actions.privateTool || (!actions.inactive && (!actions.hand || active.current?.engaged()))
        if ((actions.blocked && affected) || active.current?.stale()) control?.cancel()
        if (!actions.placing && active.current?.state.local[0]?.id === "preview") active.current.reset()
        control?.invalidate("described")
    })
    useLayoutEffect(() => {
        if (!control) return
        /** Tudo aqui descreve o que pinta. */
        const refresh = () => control.invalidate("described")
        const tool = tokenTool(
                () => latest.current.actions,
                refresh,
                () => control.camera().zoom,
            ),
            pool = imagePool(refresh, () => toast.warning("Imagem indisponível. Reabra a cena para tentar novamente."), control.track)
        const unrested = control.onRest?.(pool.destroy)
        active.current = tool
        const { state } = tool
        // As camadas do mesmo quadro usam a mesma lista, e mover um token troca só a entrada dele.
        const placed = new DrawnTokens(),
            still = new DrawnTokens(),
            none: View[] = [],
            compose = (tokens: DrawnTokens, local: View[]) =>
                tokens.compose(latest.current.actions.items, room?.motion() ?? latest.current.frames, local, room?.glimpse)
        const items = () => compose(placed, state.local)
        let known: { items: View[]; ids: Set<string> } | undefined
        /** Durante um arraste, some na hora quem saiu da visão. O que o próprio jogador arrasta continua visível. */
        const shown = (t: View) => {
            const conceals = vision?.current?.conceals
            if (!conceals || state.local.includes(t)) return true
            const { items } = latest.current.actions
            if (known?.items !== items) known = { items, ids: new Set(items.map((i) => i.id)) }
            return !conceals(t, !known.ids.has(t.id))
        }
        /** Imagens em uso. Mover um token não muda nenhuma. */
        let retained: unknown[] = []
        const retain = () => {
            const { items } = latest.current.actions,
                extra = [...(room?.glimpse?.items ?? []), ...state.local].flatMap((t) => t.image ?? []),
                next = [items, ...extra]
            if (next.length === retained.length && next.every((part, i) => part === retained[i])) return
            retained = next
            pool.retain(new Set([...items.flatMap((t) => t.image ?? []), ...extra]))
        }
        // A luz do mestre não acompanha a forma provisória das alças; a prévia do arraste continua.
        positions.current = Object.assign(() => stage("tokens", () => (tool.handles() ? compose(still, none) : items())), {
            /** Do começo do arraste até a sala confirmar ou recusar, mesmo de volta à posição de origem. */
            gesturing: () => state.local.length > 0,
        })
        const remove = control.addTool ? control.addTool(tool.tool) : control.registerTool(tool.tool)
        /** Uma camada com os tokens que passam em `belongs`, um traço por token. */
        const pieces = (slot: "objects" | "tokens" | "self", belongs: (t: View) => boolean) => {
            const seen = (f: Frame) => items().filter((t) => belongs(t) && inView(t, f) && shown(t))
            return control.register(
                slot,
                (ctx, f) => {
                    if (slot === "objects") retain()
                    for (const t of seen(f)) drawToken(ctx, t, f, pool, room?.indicators?.get(t.id))
                },
                (f) => {
                    if (slot === "objects") retain()
                    if (state.local.length && !latest.current.actions.placing) mark("tokens")
                    return { traces: seen(f).map((t) => ({ id: t.id, parts: [t, pool.version(t), room?.indicators?.get(t.id)], box: () => tokenBox(t, f) })) }
                },
            )
        }
        const scenery = (t: View) => t.layer === "decoration" || t.layer === "objects",
            layers = [pieces("objects", scenery), pieces("tokens", (t) => !scenery(t))]
        if (room) {
            // Primeira camada do quadro: fixa o instante usado pela luz e pelos tokens, mesmo quando o fundo é aproveitado.
            const instant = prepared((): Description => {
                if (room.beginFrame()) {
                    mark("tokens")
                    refresh()
                }
                return fixed()
            })
            layers.push(control.register("terrain", (_, f) => void (f?.ground || stage("tokens", () => instant.paint(f))), (f) => stage("tokens", () => instant.describe(f))))
        }
        layers.push(pieces("self", (t) => !!t.self))
        /** Quem recebe contorno agora. */
        const outlined = () => {
            const { selected, affected, owner, editor, inactive } = latest.current.actions
            items()
            const drawn = (ids: string[]) => ids.flatMap((id) => placed.get(id) ?? []).filter(shown),
                picked = drawn(selected.map((t) => t.id)),
                mates = new Set(
                    affected || !owner
                        ? []
                        : picked.flatMap((t) => {
                              const mates = placed.mates(t).filter(shown)
                              return mates.length > 1 ? mates : []
                          }),
                )
            return { picked, affected: affected ? drawn(affected) : [], mates, handles: (t: View) => !!owner && !inactive && (editor?.refs.length ?? selected.length) === 1 && !t.locked }
        }
        const rulerOf = (points: NonNullable<typeof state.ruler>) => ({
            entry: { memberId: "", at: 0, visual: { kind: "measure" as const, points, options: initialOptions } },
            meta: { memberId: "", name: "", color: room?.campaign.me.primaryColor ?? "#38bdf8" },
        })
        const marks = (f: Frame): Description => {
            const { picked, affected, mates, handles } = outlined(),
                { ruler, hint, box, destination } = state,
                rim = (kind: string, t: View, ...parts: unknown[]): Trace => ({ id: `${kind}:${t.id}`, parts: [t, ...parts], box: () => selectionBox(t, f) }),
                traces = [
                    ...destination.map((t) => rim("destination", t)),
                    ...affected.map((t) => rim("affected", t)),
                    ...[...mates].map((t) => rim("mate", t)),
                    ...picked.map((t) => rim("picked", t, handles(t))),
                ]
            if (ruler) {
                const { entry, meta } = rulerOf(ruler)
                traces.push({ id: "ruler", parts: [...ruler.flatMap(({ x, y }) => [x, y]), meta.color], box: () => visualBox(f, entry, meta) })
            }
            // A largura do aviso é a do texto mais largo possível para a fonte dele.
            if (hint) traces.push({ id: "hint", parts: [hint.point.x, hint.point.y, hint.text], box: () => boxOf([hint.point], (64 + 12 * hint.text.length) / f.camera.zoom) })
            if (box) traces.push({ id: "box", parts: box.flatMap(({ x, y }) => [x, y]), box: () => boxOf(box, 2) })
            return { traces }
        }
        const selection = control.register("selection", (ctx, f) => {
            const { picked, affected, mates, handles } = outlined()
            ctx.save()
            ctx.globalAlpha = 0.7
            ctx.setLineDash([5 / f.camera.zoom, 4 / f.camera.zoom])
            for (const t of state.destination) drawSelection(ctx, t, f, false)
            ctx.restore()
            // Com uma ação do menu em foco, o contorno mostra só quem ela muda, no lugar do grupo inteiro.
            for (const t of affected) drawAffected(ctx, t, f)
            for (const t of mates) drawGroupMember(ctx, t, f)
            for (const t of picked) drawSelection(ctx, t, f, handles(t))
            if (state.ruler) {
                const { entry, meta } = rulerOf(state.ruler)
                drawVisual(ctx, f, entry, meta)
            }
            if (state.hint) drawGestureHint(ctx, state.hint, f)
            if (state.box) {
                const [a, b] = state.box
                ctx.fillStyle = "#0ea5e933"
                ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y)
                ctx.strokeStyle = "#38bdf8"
                ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y)
            }
        }, marks)
        // O tempo do ponteiro ao desenho só vale para o quadro que já mostra o token no lugar novo.
        const drawn = engine ? control.onDraw?.(engine.diagnostics.shown) : undefined
        const modifier = (e: KeyboardEvent) => {
            if (e.key === "Shift") tool.shift(e.type === "keydown")
            if (e.key === "Control" || e.key === "Meta") tool.measure(e.ctrlKey || e.metaKey)
        }
        // Sem foco, a janela não recebe a soltura da tecla.
        const blur = () => tool.measure(false)
        window.addEventListener("keydown", modifier)
        window.addEventListener("keyup", modifier)
        window.addEventListener("blur", blur)
        // O dedo não paira: sem cursor permanente na tela dos outros. O de um mouse usado antes sai uma vez.
        let published = false
        const pointer = (e: PointerEvent) => {
            if (!room) return
            if (e.pointerType === "touch") {
                if (published) room.cursor(null)
                published = false
                return
            }
            const a = latest.current.actions
            if (a.privateTool) return
            const privateAction = a.owner && (a.placing || a.selected.some((t) => !visible(t)) || state.local.some((t) => !visible(t)))
            const point = privateAction || e.type === "pointerleave" || a.blocked ? null : control.toWorldClient(e.clientX, e.clientY)
            published = !!point
            room.cursor(point)
        }
        if (room) {
            room.bindCanvas(refresh, tool.movement, engine?.collision.crosses, engine?.movement.glide)
            control.element().addEventListener("pointermove", pointer)
            control.element().addEventListener("pointerleave", pointer)
        }
        /** Cursores alheios na posição deste quadro: um por pessoa, o mais recente. */
        const pointing = prepared(() => {
            if (!room || room.hidden) return []
            const seen = new Set<string>()
            return [...room.cursors]
                .sort((a, b) => b[1].at - a[1].at)
                .flatMap(([id, c]) => {
                    const member = room.campaign.members.find((m) => m.id === room.members.get(id))
                    if (!member || member.id === room.campaign.me.id || seen.has(member.id)) return []
                    seen.add(member.id)
                    const age = Date.now() - c.at
                    if (age < 65) refresh()
                    return [{ id: member.id, at: interpolate(c.from, c.point, age), color: member.primaryColor, label: c.name ?? member.name }]
                })
        })
        const cursors = room
            ? control.register(
                  "selection",
                  (ctx, f) => {
                      for (const { at, color, label } of pointing.paint(f)) {
                          ctx.save()
                          ctx.translate(at.x, at.y)
                          ctx.scale(1 / f.camera.zoom, 1 / f.camera.zoom)
                          ctx.fillStyle = color
                          ctx.beginPath()
                          ctx.moveTo(0, 0)
                          ctx.lineTo(5, 18)
                          ctx.lineTo(15, 11)
                          ctx.fill()
                          ctx.font = "bold 13px sans-serif"
                          ctx.textAlign = "left"
                          ctx.textBaseline = "middle"
                          ctx.fillStyle = "#121521"
                          ctx.fillRect(12, 12, ctx.measureText(label).width + 12, 22)
                          ctx.fillStyle = "white"
                          ctx.fillText(label, 18, 23)
                          ctx.restore()
                      }
                  },
                  (f) => ({
                      traces: pointing.describe(f).map(({ id, at, color, label }) => ({
                          id,
                          parts: [at.x, at.y, color, label],
                          box: () => boxOf([at], (40 + 16 * label.length) / f.camera.zoom),
                      })),
                  }),
              )
            : undefined
        return () => {
            if (room) {
                room.bindCanvas()
                control.element().removeEventListener("pointermove", pointer)
                control.element().removeEventListener("pointerleave", pointer)
                room.cursor(null)
                cursors?.()
            }
            window.removeEventListener("keydown", modifier)
            window.removeEventListener("keyup", modifier)
            window.removeEventListener("blur", blur)
            // Trocar de cena no meio do arraste desmonta a ferramenta: o motor preso ao gesto é solto junto.
            tool.release()
            drawn?.()
            active.current = null
            positions.current = null
            remove()
            selection()
            layers.forEach((off) => off())
            unrested?.()
            pool.destroy()
        }
    }, [control, room, vision, engine])
    return positions
}
