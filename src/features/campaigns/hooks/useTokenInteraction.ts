import { useLayoutEffect, useRef, type RefObject } from "react"
import { toast } from "sonner"
import type { Control } from "../components/maps/MapViewport"
import { tokenTool, type Actions } from "../tokens/interaction"
import { imagePool } from "../tokens/animation"
import { drawAffected, drawGestureHint, drawGroupMember, drawSelection, drawToken, inView } from "../tokens/renderer"
import { DrawnTokens } from "../tokens/reconciliation"
import type { View } from "../tokens/schema"
import type { Preview } from "../server/token-realtime"
import { useRoom, interpolate } from "../table/realtime/session"
import { visible } from "../tokens/permissions"
import { drawVisual } from "../tools/renderer"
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
        control?.invalidate()
    })
    useLayoutEffect(() => {
        if (!control) return
        const tool = tokenTool(
                () => latest.current.actions,
                control.invalidate,
                () => control.camera().zoom,
            ),
            pool = imagePool(control.invalidate, () => toast.warning("Imagem indisponível. Reabra a cena para tentar novamente."), control.track)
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
        positions.current = Object.assign(() => (tool.handles() ? compose(still, none) : items()), {
            /** Do começo do arraste até a sala confirmar ou recusar, mesmo de volta à posição de origem. */
            gesturing: () => state.local.length > 0,
        })
        const remove = control.addTool ? control.addTool(tool.tool) : control.registerTool(tool.tool)
        const layers = (["objects", "tokens"] as const).map((slot) =>
            control.register(slot, (ctx, f) => {
                if (slot === "objects") retain()
                for (const t of items())
                    if ((slot === "objects") === (t.layer === "decoration" || t.layer === "objects") && inView(t, f) && shown(t))
                        drawToken(ctx, t, f, pool, room?.indicators?.get(t.id))
            }),
        )
        if (room)
            layers.push(
                // Primeira camada do quadro: fixa o instante usado pela luz e pelos tokens.
                control.register("terrain", (_, f) => {
                    if (!f?.ground && room.beginFrame()) control.invalidate()
                }),
            )
        layers.push(
            control.register("self", (ctx, f) => {
                for (const t of items()) if (t.self && inView(t, f) && shown(t)) drawToken(ctx, t, f, pool, room?.indicators?.get(t.id))
            }),
        )
        const selection = control.register("selection", (ctx, f) => {
            const { selected, affected, owner, editor, inactive } = latest.current.actions
            ctx.save()
            ctx.globalAlpha = 0.7
            ctx.setLineDash([5 / f.camera.zoom, 4 / f.camera.zoom])
            for (const t of state.destination) drawSelection(ctx, t, f, false)
            ctx.restore()
            items()
            const drawn = (ids: string[]) => ids.flatMap((id) => placed.get(id) ?? []).filter(shown),
                picked = drawn(selected.map((t) => t.id))
            // Com uma ação do menu em foco, o contorno mostra só quem ela muda, no lugar do grupo inteiro.
            if (affected) {
                for (const t of drawn(affected)) drawAffected(ctx, t, f)
            } else if (owner)
                for (const t of new Set(
                    picked.flatMap((t) => {
                        const mates = placed.mates(t).filter(shown)
                        return mates.length > 1 ? mates : []
                    }),
                ))
                    drawGroupMember(ctx, t, f)
            for (const t of picked)
                drawSelection(ctx, t, f, owner && !inactive && (editor?.refs.length ?? selected.length) === 1 && !t.locked)
            if (state.ruler)
                drawVisual(
                    ctx,
                    f,
                    { memberId: "", at: 0, visual: { kind: "measure", points: state.ruler, options: initialOptions } },
                    { memberId: "", name: "", color: room?.campaign.me.primaryColor ?? "#38bdf8" },
                )
            if (state.hint) drawGestureHint(ctx, state.hint, f)
            if (state.box) {
                const [a, b] = state.box
                ctx.fillStyle = "#0ea5e933"
                ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y)
                ctx.strokeStyle = "#38bdf8"
                ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y)
            }
        })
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
            room.bindCanvas(control.invalidate, tool.movement, engine?.collision.crosses, engine?.movement.glide)
            control.element().addEventListener("pointermove", pointer)
            control.element().addEventListener("pointerleave", pointer)
        }
        const cursors = room
            ? control.register("selection", (ctx, f) => {
                  if (room.hidden) return
                  const seen = new Set<string>()
                  for (const [id, c] of [...room.cursors].sort((a, b) => b[1].at - a[1].at)) {
                      const member = room.campaign.members.find((m) => m.id === room.members.get(id))
                      if (!member || member.id === room.campaign.me.id || seen.has(member.id)) continue
                      seen.add(member.id)
                      const age = Date.now() - c.at,
                          p = interpolate(c.from, c.point, age)
                      if (age < 65) control.invalidate()
                      ctx.save()
                      ctx.translate(p.x, p.y)
                      ctx.scale(1 / f.camera.zoom, 1 / f.camera.zoom)
                      ctx.fillStyle = member.primaryColor
                      ctx.beginPath()
                      ctx.moveTo(0, 0)
                      ctx.lineTo(5, 18)
                      ctx.lineTo(15, 11)
                      ctx.fill()
                      ctx.font = "bold 13px sans-serif"
                      ctx.textAlign = "left"
                      ctx.textBaseline = "middle"
                      ctx.fillStyle = "#121521"
                      const label = c.name ?? member.name
                      ctx.fillRect(12, 12, ctx.measureText(label).width + 12, 22)
                      ctx.fillStyle = "white"
                      ctx.fillText(label, 18, 23)
                      ctx.restore()
                  }
              })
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
