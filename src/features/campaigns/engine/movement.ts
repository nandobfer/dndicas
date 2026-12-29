import { EngineFailure, type EngineCore, type EngineKind, type Glide, type MovementSpace, type Mover, type Origin, type Point } from "@/features/vtt-engine/contracts"
import type { Diagnostics } from "@/features/vtt-engine/diagnostics"
import type { EngineRuntime } from "@/features/vtt-engine/runtime"
import type { Grid } from "../maps/schema"
import { GLIDE, glideFrames, gliding, placeFrame, type MovePreview } from "../table/realtime/motion"
import type { View } from "../tokens/schema"
import { classicMovement, type Movement } from "./classic-movement"
import { COMPARE_MS } from "./collision"
import { checking } from "./frame-profiler"
import type { MovementUsage } from "./telemetry"

const names = ["movement"] as const
const finite = (p: Point) => Number.isFinite(p.x) && Number.isFinite(p.y)
const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y
const sameView = (a: View, b: View) =>
    a.groupId === b.groupId && same(a.position, b.position) && a.size.width === b.size.width && a.size.height === b.size.height
const samePlaces = (a: View[], b: View[]) => {
    const places = new Map(b.map((t) => [t.id, t.position]))
    return a.length === b.length && a.every((t) => same(t.position, places.get(t.id) ?? { x: NaN, y: NaN }))
}
/** Quadro oficial, já filtrado pelo servidor para este participante. */
type Official = { items: View[]; revision: number; byId: Map<string, View> }
const index = (items: View[]) => new Map(items.map((t) => [t.id, t]))
/** O que um núcleo já sabe desta cena. */
type Scene = {
    space: MovementSpace
    /** Último quadro oficial aplicado, e a ordem do lote. */
    official?: Official
    lot: number
    /** Lista da mesa sobre a qual `group` foi pego. */
    items?: View[]
    /** Tokens pegos e quem anda junto, na ordem do núcleo. */
    group?: View[]
    held: View[]
    tracks: Map<MovePreview, { id: number; count: number }>
    lastTrack: number
}

/**
 * Tokens em movimento pelo motor escolhido. O núcleo acompanha o quadro oficial deste participante (`confirm`), também de quem só observa,
 * e recebe só o que muda. Posições ainda não confirmadas entram à parte, no começo de cada gesto, e nada daqui volta para o quadro. Trocar
 * de andar, perspectiva ou acesso (`scope`) esvazia tudo.
 */
export class TableMovement {
    private readonly scenes = new Map<EngineCore, Scene>()
    private scope?: string
    /** Números deste aparelho para tokens e grupos da cena: o motor não recebe identificador nenhum. */
    private keys = new Map<string, number>()
    private ids = new Map<number, string>()
    private groups = new Map<string, number>()
    private official?: Official
    /** Lista da mesa comparada com o quadro oficial. `pending`: quem aparece fora dele. Ausente se as duas não têm os mesmos tokens. */
    private present?: { items: View[]; official?: Official; byId: Map<string, View>; pending?: View[] }
    private readonly comparedAt = { carry: -Infinity, land: -Infinity, glide: -Infinity }
    /** Instante do último movimento do ponteiro, até `carry` responder. */
    private asked?: number

    constructor(
        private readonly runtime: EngineRuntime,
        private readonly diagnostics: () => Diagnostics,
        private readonly usage: MovementUsage,
    ) {}

    /** Movimento de uma cena vista por alguém. `scope` identifica campanha, publicação, andar, pessoa, perspectiva e acesso. */
    view(scope: string): Movement & { confirm(board: { items: View[]; revision: number }): void; discard(): void } {
        const enter = () => {
            if (this.scope !== scope) this.forget()
            this.scope = scope
        }
        return {
            /** Chegou um quadro oficial. Um mais antigo não muda nada. */
            confirm: ({ items, revision }) => {
                enter()
                if (this.official && (items === this.official.items || revision < this.official.revision)) return
                this.official = { items, revision, byId: index(items) }
                this.safely(
                    () => undefined,
                    () => this.runtime.use("movement", (core) => void this.scene(core), true),
                )
            },
            begin: () => {
                enter()
                this.asked = undefined
                this.runtime.begin(names)
                this.usage.begin(this.runtime.kind("movement"))
            },
            aim: () => void (this.asked = performance.now()),
            end: (outcome = "cancelled") => {
                this.usage.end(outcome)
                this.diagnostics().steady()
                this.runtime.end(names)
            },
            sent: (cmd) => this.usage.sent(cmd, this.runtime.kind("movement")),
            carry: this.carry,
            land: this.land,
            discard: () => {
                if (this.scope === scope) this.forget()
            },
        }
    }
    private readonly carry: Movement["carry"] = (items, group, delta) => {
        const reference = () => classicMovement.carry(items, group, delta)
        if (!finite(delta) || !this.holds(items, group)) return reference()
        let kind: EngineKind = "classic"
        const moved = this.safely(reference, () =>
            this.runtime.use("movement", (core) => {
                kind = core.kind
                return this.timed(
                    core,
                    "carry",
                    () => {
                        const scene = this.hold(core, items, group),
                            points = scene.space.carry(delta)
                        return scene.held.map((t, i) => ({ ...t, position: points[i] }))
                    },
                    (answer) => samePlaces(answer, reference()),
                )
            }),
        )
        // O destino encaixado e a confirmação da sala também passam por aqui, sem o ponteiro ter andado.
        if (this.asked !== undefined) this.diagnostics().steered(kind, this.asked)
        this.asked = undefined
        return moved
    }
    private readonly land: Movement["land"] = (grid: Grid, items, group, p, free) => {
        const reference = () => classicMovement.land(grid, items, group, p, free)
        if (free || !grid.enabled || !grid.snap || !finite(p) || !this.holds(items, group)) return reference()
        return this.safely(reference, () =>
            this.runtime.use("movement", (core) =>
                this.timed(
                    core,
                    "land",
                    () => this.hold(core, items, group).space.land(grid, p),
                    (answer) => same(answer, reference()),
                ),
            ),
        )
    }
    /** Arrastes de outras pessoas no instante do quadro. Usa o motor que estiver pronto, sem mandar carregar. */
    readonly glide = (frames: MovePreview[], now: number): MovePreview[] => {
        const active = frames.filter((frame) => gliding(frame, now)),
            reference = () => glideFrames(frames, now)
        if (!active.length) return frames
        return this.safely(reference, () =>
            this.runtime.use(
                "movement",
                (core) =>
                    this.timed(
                        core,
                        "glide",
                        () => this.sample(this.scene(core), frames, active, now),
                        (answer) => JSON.stringify(answer) === JSON.stringify(reference()),
                    ),
                true,
            ),
        )
    }
    private sample(scene: Scene, frames: MovePreview[], active: MovePreview[], now: number) {
        const { space, tracks } = scene
        for (const [frame, { id }] of tracks)
            if (!active.includes(frame)) {
                space.unfollow(id)
                tracks.delete(frame)
            }
        for (const frame of active) {
            if (tracks.has(frame)) continue
            const glides: Glide[] = []
            placeFrame(frame, (from, to) => (glides.push({ from, to }), to))
            const id = ++scene.lastTrack
            space.follow(id, frame.at, glides)
            tracks.set(frame, { id, count: glides.length })
        }
        const points = space.sample(now, GLIDE),
            starts = new Map<MovePreview, number>()
        let total = 0
        for (const [frame, { count }] of tracks) {
            starts.set(frame, total)
            total += count
        }
        if (points.length !== total) throw new EngineFailure("result")
        return frames.map((frame) => {
            let next = starts.get(frame)
            return next === undefined ? frame : placeFrame(frame, () => points[next!++])
        })
    }
    /** A lista da mesa e o quadro oficial têm os mesmos tokens e grupos, e todos os pegos estão lá. Fora disso, vale a conta direta. */
    private holds(items: View[], group: View[]) {
        const { official } = this
        if (this.present?.items !== items || this.present.official !== official) {
            const byId = index(items),
                before = (t: View) => official?.byId.get(t.id),
                matches = byId.size === official?.byId.size && items.every((t) => before(t) && before(t)!.groupId === t.groupId)
            this.present = { items, official, byId, pending: matches ? items.filter((t) => t !== before(t) && !sameView(t, before(t)!)) : undefined }
        }
        return !!this.present.pending && !!group.length && group.every((t) => this.present!.byId.has(t.id))
    }
    /** A cena deste núcleo, em dia com o quadro oficial. */
    private scene(core: EngineCore) {
        let scene = this.scenes.get(core)
        if (!scene) {
            // Só um núcleo Rust por vez: o anterior já foi solto.
            for (const old of this.scenes.keys()) if (old.kind === core.kind) this.scenes.delete(old)
            scene = { space: core.movement.open(), lot: 0, held: [], tracks: new Map(), lastTrack: 0 }
            this.scenes.set(core, scene)
        }
        if (this.official && scene.official !== this.official) this.sync(scene, this.official)
        return scene
    }
    private hold(core: EngineCore, items: View[], group: View[]) {
        const scene = this.scene(core)
        if (scene.group === group && scene.items === items) return scene
        scene.group = undefined
        const { byId, pending = [] } = this.present!,
            taken = index(group),
            groups = new Set(group.map((t) => t.groupId)),
            origin = (t: View): Origin => ({ key: this.key(t.id), position: t.position, size: { width: t.size.width, height: t.size.height } }),
            mates = pending.filter((t) => t.groupId && groups.has(t.groupId) && !taken.has(t.id))
        scene.held = scene.space.grab(group.map(origin), mates.map(origin)).map((key) => {
            const id = this.ids.get(key) ?? "",
                t = taken.get(id) ?? byId.get(id)
            if (!t) throw new EngineFailure("result")
            return t
        })
        scene.group = group
        scene.items = items
        return scene
    }
    /** Leva ao núcleo só o que mudou desde o último quadro oficial. O primeiro vai inteiro. */
    private sync(scene: Scene, official: Official) {
        const known = scene.official?.byId,
            upserts: Mover[] = []
        for (const [id, t] of official.byId) {
            const before = known?.get(id)
            if (before && (before === t || sameView(before, t))) continue
            const { width, height } = t.size
            upserts.push({ key: this.key(id), group: t.groupId ? this.number(this.groups, t.groupId) : 0, position: t.position, size: { width, height } })
        }
        const removed = [...(known?.keys() ?? [])].filter((id) => !official.byId.has(id)).map((id) => this.key(id))
        if (!known || upserts.length || removed.length) {
            scene.group = undefined
            const { revision } = official
            if (!scene.space.apply({ revision, lot: ++scene.lot, replace: !known, upserts, removed })) throw new EngineFailure("result")
        }
        scene.official = official
    }
    private number(numbers: Map<string, number>, id: string) {
        let n = numbers.get(id)
        if (!n) numbers.set(id, (n = numbers.size + 1))
        return n
    }
    private key(id: string) {
        const key = this.number(this.keys, id)
        this.ids.set(key, id)
        return key
    }
    /** Mede a conta e, no Rust, confere uma por segundo com o clássico. Se divergirem, vale o clássico. */
    private timed<T>(core: EngineCore, what: keyof TableMovement["comparedAt"], run: () => T, agrees: (answer: T) => boolean) {
        const began = performance.now(),
            answer = run(),
            done = performance.now()
        this.diagnostics().operation("movement", core.kind, done - began)
        if (core.kind === "rust" && done - this.comparedAt[what] >= COMPARE_MS) {
            this.comparedAt[what] = done
            const agreed = checking(() => agrees(answer))
            this.usage.compared(agreed)
            if (!agreed) throw new EngineFailure("divergence")
        }
        return answer
    }
    /** Uma cena que nem o estado clássico aceita não pode travar o arraste: vale a conta direta. */
    private safely<T>(reference: () => T, run: () => T) {
        try {
            return run()
        } catch {
            this.scenes.clear()
            return reference()
        }
    }
    private forget() {
        for (const { space } of this.scenes.values())
            try {
                space.clear()
            } catch {
                // O núcleo parou: a próxima operação cai no clássico.
            }
        this.scenes.clear()
        this.keys = new Map()
        this.ids = new Map()
        this.groups = new Map()
        this.scope = this.official = this.present = this.asked = undefined
    }
    /** Saída da mesa. */
    release() {
        this.runtime.end(names)
        this.usage.end("cancelled")
        this.forget()
        this.comparedAt.carry = this.comparedAt.land = this.comparedAt.glide = -Infinity
    }
}
