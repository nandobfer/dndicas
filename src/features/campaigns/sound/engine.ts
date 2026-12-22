import { channels, EFFECT_WINDOW, type Channel, type ChannelState, type ChannelView, type SoundEffect } from "./schema"
import { drift, DRIFT, positionAt, settle, type SyncedSound } from "./playback"
import { personalDefaults, personalGain, type Personal } from "./preferences"

/** O que cada canal está fazendo neste aparelho, que pode diferir do estado da mesa. */
export type Hearing = "parado" | "carregando" | "tocando" | "pausado" | "bloqueado" | "falha"
export type Heard = { channels: Record<Channel, Hearing>; blocked: boolean; elsewhere: boolean }
export const silentHeard: Heard = { channels: { musica: "parado", ambiente: "parado" }, blocked: false, elsewhere: false }

export type TrackRef = { id: string; version?: string }
export type SoundIO = {
    load(track: TrackRef, signal: AbortSignal): Promise<Blob>
    context(): AudioContext
    audio(): HTMLAudioElement
}
export const browserIO = (load: SoundIO["load"]): SoundIO => ({ load, context: () => new AudioContext(), audio: () => new Audio() })

const SWAP = 0.8
const TOGGLE = 0.25
const CACHE = 64 * 1024 * 1024
const DUCKED = 0.35
/** WAV mudo de um instante: tocado no gesto do usuário, libera o elemento para tocar sozinho depois (iOS). */
const SILENCE = "data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQIAAAAAAA=="

type Deck = {
    el: HTMLAudioElement
    gain: GainNode
    track?: string
    url?: string
    /** Já recebeu a transição de entrada. */
    on?: boolean
    /** Duração da próxima entrada: longa na troca de faixa, curta ao retomar. */
    rise: number
    stopping?: ReturnType<typeof setTimeout>
    blessed?: boolean
}
type Line = {
    gain?: GainNode
    /** Dois toca-discos por canal: na troca, um some enquanto o outro surge. */
    decks: Deck[]
    front: number
    revision: number
    epoch: number
    hearing: Hearing
    failed?: string
    loading?: { id: string; abort: AbortController; file: Promise<Blob> }
}
const newLine = (): Line => ({ decks: [], front: 0, revision: -1, epoch: 0, hearing: "parado" })

/**
 * Toca o estado da mesa neste aparelho. Cada canal só é refeito quando a revisão dele muda; refazer é idempotente, e a
 * posição só é corrigida quando o desvio passa de `DRIFT`. O contexto de áudio é próprio: nada daqui chega à chamada,
 * às faixas de voz gravadas ou aos sons de dados.
 */
export class SoundEngine {
    private lines: Record<Channel, Line> = { musica: newLine(), ambiente: newLine() }
    private state?: SyncedSound
    private ctx?: AudioContext
    private master?: GainNode
    private effectGain?: GainNode
    private personal: Personal = personalDefaults
    private ducked = false
    private active = true
    private blocked = false
    private disposed = false
    private probing?: ReturnType<typeof setTimeout>
    private seen = new Set<string>()
    private files = new Map<string, Blob>()
    private effects = new Set<AudioBufferSourceNode>()
    private effectLoads = new AbortController()

    constructor(
        private io: SoundIO,
        private changed: (heard: Heard) => void,
    ) {}

    heard(): Heard {
        return {
            channels: { musica: this.lines.musica.hearing, ambiente: this.lines.ambiente.hearing },
            blocked: this.blocked,
            elsewhere: !this.active,
        }
    }
    private notify() {
        if (!this.disposed) this.changed(this.heard())
    }
    private now() {
        return Date.now() + (this.state?.offset ?? 0)
    }

    apply(state: SyncedSound) {
        this.state = state
        for (const name of channels) {
            const line = this.lines[name]
            if (state.channels[name].revision <= line.revision) continue
            line.revision = state.channels[name].revision
            line.failed = undefined
            void this.sync(name)
        }
    }
    /** Revisão periódica: fim de faixa, desvio de posição e aba que voltou do segundo plano. */
    tick() {
        for (const name of channels) void this.sync(name)
    }
    retry(name: Channel) {
        this.lines[name].failed = undefined
        void this.sync(name)
    }
    setPersonal(personal: Personal) {
        this.personal = personal
        this.levels()
    }
    setDucked(ducked: boolean) {
        if (this.ducked === ducked) return
        this.ducked = ducked
        this.levels()
    }
    /** Só uma aba do navegador toca. Ao perder a vez, os canais se calam aqui sem mudar a mesa. */
    setActive(active: boolean) {
        if (this.active === active) return
        this.active = active
        if (!active) this.stopEffects()
        this.tick()
        this.notify()
    }

    private graph() {
        if (this.ctx) return this.ctx
        const ctx = (this.ctx = this.io.context())
        const node = (to: AudioNode) => {
            const gain = ctx.createGain()
            gain.connect(to)
            return gain
        }
        this.master = node(ctx.destination)
        this.effectGain = node(this.master)
        for (const name of channels) {
            const line = this.lines[name],
                channel = (line.gain = node(this.master))
            line.decks = [0, 1].map(() => {
                const el = this.io.audio(),
                    gain = node(channel)
                el.preload = "auto"
                gain.gain.value = 0
                ctx.createMediaElementSource(el).connect(gain)
                return { el, gain, rise: TOGGLE }
            })
        }
        ctx.addEventListener("statechange", () => {
            if (this.disposed) return
            // O iOS interrompe o contexto numa ligação ou em segundo plano: volta a pedir a ativação.
            if (ctx.state === "running") this.release()
            else if (this.playing()) this.probe()
        })
        this.levels(0)
        return ctx
    }
    private playing() {
        return this.active && channels.some((name) => this.state?.channels[name].status === "tocando")
    }
    private targets = new WeakMap<GainNode, number>()
    private ramp(node: GainNode | undefined, value: number, seconds: number) {
        if (!node || !this.ctx || this.targets.get(node) === value) return
        this.targets.set(node, value)
        if (seconds) node.gain.setTargetAtTime(value, this.ctx.currentTime, seconds / 4)
        else node.gain.value = value
    }
    /** Ganho final = volume da mesa × ajuste pessoal × redução por fala. */
    private levels(seconds = 0.12) {
        const { personal } = this
        this.ramp(this.master, this.ducked && personal.duck ? DUCKED : 1, seconds && (this.ducked ? 0.3 : 1.2))
        this.ramp(this.effectGain, personalGain(personal, "efeito"), seconds)
        for (const name of channels)
            this.ramp(this.lines[name].gain, ((this.state?.channels[name].volume ?? 0) / 100) * personalGain(personal, name), seconds)
    }

    /** Chamado dentro de um gesto do usuário. */
    unlock() {
        if (this.disposed) return
        const ctx = this.graph()
        if (ctx.state === "running" && !this.blocked && this.lines.musica.decks[0]!.blessed) return
        for (const deck of channels.flatMap((name) => this.lines[name].decks)) {
            if (deck.blessed) continue
            deck.blessed = true
            if (!deck.track) deck.el.src = SILENCE
            void Promise.resolve(deck.el.play()).then(
                () => {
                    if (!deck.track) deck.el.pause()
                },
                () => undefined,
            )
        }
        if (ctx.state === "running") this.release()
        else this.probe()
    }
    private release() {
        clearTimeout(this.probing)
        this.probing = undefined
        if (this.blocked) {
            this.blocked = false
            this.notify()
        }
        this.tick()
    }
    /** `resume()` fica pendente enquanto o navegador bloqueia: espere um instante antes de avisar. */
    private probe() {
        const { ctx } = this
        if (!ctx || this.disposed) return
        void Promise.resolve(ctx.resume()).catch(() => undefined)
        this.probing ??= setTimeout(() => {
            this.probing = undefined
            if (this.disposed || ctx.state === "running") return
            this.block()
        }, 400)
    }
    private block() {
        this.blocked = true
        for (const name of channels) {
            const line = this.lines[name]
            if (line.hearing === "tocando" || (line.hearing === "carregando" && !line.loading)) line.hearing = "bloqueado"
        }
        this.notify()
    }

    private mark(line: Line, hearing: Hearing) {
        if (line.hearing === hearing) return
        line.hearing = hearing
        this.notify()
    }
    private async sync(name: Channel) {
        const line = this.lines[name]
        if (this.disposed || !this.state) return
        const epoch = ++line.epoch
        const stale = () => this.disposed || line.epoch !== epoch
        const want: ChannelView = settle(this.state.channels[name], this.now())
        this.levels()
        const id = want.trackId
        if (!this.active || !id || want.status === "parado") {
            this.abandon(line)
            this.quiet(line, TOGGLE)
            return this.mark(line, "parado")
        }
        if (line.failed === id) return this.mark(line, "falha")
        const wanted = want.status === "tocando"
        const swapped = line.decks[line.front]?.track !== id
        if (swapped) {
            let blob = this.files.get(id)
            if (!blob) {
                if (wanted) this.mark(line, "carregando")
                else this.quiet(line, TOGGLE)
                try {
                    blob = await this.fetch(line, { id, version: want.version })
                } catch {
                    if (!stale()) this.fail(line, id)
                    return
                }
                if (stale()) return
            }
            this.graph()
            // A anterior some enquanto a nova surge: cada uma tem o próprio elemento e nenhuma é cortada.
            this.stopDeck(line.decks[line.front]!, SWAP, true)
            line.front = 1 - line.front
            this.load(line.decks[line.front]!, id, blob)
        }
        const deck = line.decks[line.front]!
        try {
            await this.prepared(deck.el)
        } catch {
            if (stale()) return
            this.files.delete(id)
            this.drop(deck)
            this.fail(line, id)
            return
        }
        if (stale()) return
        const { el } = deck
        el.loop = want.loop
        if (!wanted) {
            this.stopDeck(deck, TOGGLE)
            if (el.paused) this.seek(el, want)
            return this.mark(line, "pausado")
        }
        const position = this.target(el, want)
        const fresh = swapped && position < DRIFT
        if (fresh) el.currentTime = 0
        else if (swapped || drift(el.currentTime * 1000, position, this.length(el, want), want.loop) > DRIFT) el.currentTime = position / 1000
        clearTimeout(deck.stopping)
        deck.stopping = undefined
        if (el.paused && !(el.ended && !want.loop && !swapped && position > DRIFT)) {
            try {
                await el.play()
            } catch (error) {
                if (stale()) return
                const reason = (error as { name?: string }).name
                if (reason === "NotAllowedError") {
                    line.hearing = "tocando"
                    return this.block()
                }
                if (reason === "AbortError") return
                return this.fail(line, id)
            }
            if (stale()) return
        }
        if (!deck.on) {
            deck.on = true
            this.ramp(deck.gain, 1, deck.rise)
            deck.rise = TOGGLE
        }
        if (this.ctx!.state !== "running") {
            this.probe()
            return this.mark(line, this.blocked ? "bloqueado" : "carregando")
        }
        this.mark(line, "tocando")
    }
    private length(el: HTMLAudioElement, want: ChannelState) {
        return Number.isFinite(el.duration) && el.duration > 0 ? el.duration * 1000 : want.durationMs
    }
    /** A duração do arquivo decodificado difere alguns milissegundos da catalogada: não busque além do fim. */
    private target(el: HTMLAudioElement, want: ChannelState) {
        return Math.min(positionAt(want, this.now()), Math.max(0, this.length(el, want) - 50))
    }
    private seek(el: HTMLAudioElement, want: ChannelState) {
        const position = this.target(el, want)
        if (Math.abs(el.currentTime * 1000 - position) > 250) el.currentTime = position / 1000
    }
    private fail(line: Line, id: string) {
        line.failed = id
        this.quiet(line, TOGGLE)
        this.mark(line, "falha")
    }

    /** Um download por canal: pedir outra faixa cancela o anterior; pedir a mesma aproveita o que já está em curso. */
    private async fetch(line: Line, track: TrackRef) {
        if (line.loading?.id !== track.id) {
            this.abandon(line)
            const abort = new AbortController()
            line.loading = { id: track.id, abort, file: this.io.load(track, abort.signal) }
        }
        const { loading } = line
        try {
            const blob = await loading.file
            this.keep(track.id, blob)
            return blob
        } finally {
            if (line.loading === loading) line.loading = undefined
        }
    }
    private abandon(line: Line) {
        line.loading?.abort.abort()
        line.loading = undefined
    }
    /** Faixas recentes ficam na memória para a volta ser imediata, até o limite. */
    private keep(id: string, blob: Blob) {
        this.files.delete(id)
        this.files.set(id, blob)
        let total = [...this.files.values()].reduce((sum, file) => sum + file.size, 0)
        for (const [old, file] of this.files) {
            if (total <= CACHE || old === id) break
            this.files.delete(old)
            total -= file.size
        }
    }

    private load(deck: Deck, id: string, blob: Blob) {
        this.drop(deck)
        deck.track = id
        deck.rise = SWAP
        deck.url = URL.createObjectURL(blob)
        this.ramp(deck.gain, 0, 0.004)
        deck.el.src = deck.url
        deck.el.load()
    }
    private prepared(el: HTMLAudioElement) {
        if (el.error) return Promise.reject(new Error("Áudio inválido"))
        if (el.readyState >= 1) return Promise.resolve()
        return new Promise<void>((resolve, reject) => {
            const done = (run: () => void) => () => {
                el.removeEventListener("loadedmetadata", ready)
                el.removeEventListener("error", failed)
                run()
            }
            const ready = done(resolve),
                failed = done(() => reject(new Error("Áudio inválido")))
            el.addEventListener("loadedmetadata", ready)
            el.addEventListener("error", failed)
        })
    }
    private quiet(line: Line, seconds: number) {
        const deck = line.decks[line.front]
        if (deck) this.stopDeck(deck, seconds)
    }
    private stopDeck(deck: Deck, seconds: number, drop = false) {
        const end = () => {
            deck.stopping = undefined
            if (drop) this.drop(deck)
            else deck.el.pause()
        }
        if (deck.el.paused || !deck.track) {
            deck.on = false
            return end()
        }
        if (deck.stopping !== undefined && !drop) return
        clearTimeout(deck.stopping)
        deck.on = false
        this.ramp(deck.gain, 0, seconds)
        deck.stopping = setTimeout(end, seconds * 1000 + 60)
    }
    private drop(deck: Deck) {
        clearTimeout(deck.stopping)
        deck.stopping = undefined
        deck.on = false
        if (!deck.track) return
        deck.track = undefined
        deck.el.pause()
        deck.el.removeAttribute("src")
        deck.el.load()
        if (deck.url) URL.revokeObjectURL(deck.url)
        deck.url = undefined
    }

    /** Efeito pontual por cima dos canais. O ID impede repetir; atrasado, ele não toca mais. */
    async effect({ id, trackId, at }: SoundEffect) {
        if (this.disposed || this.seen.has(id)) return
        this.seen.add(id)
        if (this.seen.size > 256) this.seen.delete(this.seen.values().next().value!)
        const late = () => this.disposed || !this.active || this.now() - at > EFFECT_WINDOW
        if (late()) return
        const ctx = this.graph()
        if (ctx.state !== "running") this.probe()
        try {
            const blob = this.files.get(trackId) ?? (await this.io.load({ id: trackId }, this.effectLoads.signal))
            this.keep(trackId, blob)
            const buffer = await ctx.decodeAudioData(await blob.arrayBuffer())
            if (late() || ctx.state !== "running") return
            const source = ctx.createBufferSource()
            source.buffer = buffer
            source.connect(this.effectGain!)
            source.onended = () => {
                this.effects.delete(source)
                source.disconnect()
            }
            this.effects.add(source)
            source.start()
        } catch {
            /* Um efeito perdido não interrompe os canais. */
        }
    }
    private stopEffects() {
        for (const source of this.effects) source.stop()
        this.effects.clear()
    }

    dispose() {
        if (this.disposed) return
        this.disposed = true
        clearTimeout(this.probing)
        this.effectLoads.abort()
        this.stopEffects()
        for (const name of channels) {
            const line = this.lines[name]
            this.abandon(line)
            for (const deck of line.decks) this.drop(deck)
        }
        this.files.clear()
        void Promise.resolve(this.ctx?.close()).catch(() => undefined)
    }
}
