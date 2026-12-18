"use client"

import { useRef, useState } from "react"
import { Dices, RotateCcw, Trash2, Volume2, VolumeX } from "lucide-react"
import { GlassButton } from "@/components/ui/glass-button"
import { GlassCard } from "@/components/ui/glass-card"
import { GlassNumberInput } from "@/components/ui/glass-number-input"
import { GlassSelector } from "@/components/ui/glass-selector"
import { requestDiceRoll } from "../../dice-api"
import { DICE_TYPES, type DiceRollMode, type DiceType } from "../../types"
import { engines, type Engine } from "../../visual/adapters"
import { DiceResultTooltip } from "../dice-result-tooltip"
import { DiceModeSelector } from "../dice-mode-selector"
import { DiceLabSurface, type LabBackground, type LabSize, type LabThrow } from "./dice-lab-surface"

const engineIds = Object.keys(engines) as Engine[]
const palette = { Azul: "#287cff", Vermelho: "#ee334d", Verde: "#10bd85", Violeta: "#a36afa", Âmbar: "#f19824" }
const presets = [...DICE_TYPES, "Orientação", "Misto"] as const
type Preset = typeof presets[number]

function termsFor(preset: Preset, quantity: number) {
    const single = (dice: DiceType) => ({ dice, quantity: 1 })
    if (preset === "Orientação") return [single("d20"), single("d4")]
    if (preset === "Misto") return DICE_TYPES.map(single)
    return [{ dice: preset, quantity }]
}

export function DiceLab({ initialEngine = "all" }: { initialEngine?: Engine | "all" }) {
    const [engine, setEngine] = useState<Engine | "all">(initialEngine)
    const [background, setBackground] = useState<LabBackground>("Pedra")
    const [size, setSize] = useState<LabSize>("Livre")
    const [sounds, setSounds] = useState(false)
    const [preset, setPreset] = useState<Preset>("d20")
    const [quantity, setQuantity] = useState(1)
    const [modifier, setModifier] = useState(0)
    const [mode, setMode] = useState<DiceRollMode>("normal")
    const [color, setColor] = useState(palette.Azul)
    const [rolls, setRolls] = useState<LabThrow[]>([])
    const [pending, setPending] = useState(0)
    const [error, setError] = useState("")
    const generation = useRef(0)
    const terms = termsFor(preset, quantity)
    const allowMode = preset === "Orientação" || (preset === "d20" && quantity === 1)
    const last = rolls.at(-1)

    async function launch() {
        const version = generation.current
        setPending(n => n + 1)
        setError("")
        try {
            const result = await requestDiceRoll({ terms, mode: allowMode ? mode : "normal", source: "manual", modifier,
                label: "Laboratório de dados", modifierParts: modifier ? [{ label: "Manual", value: modifier, color: "manual" }] : undefined })
            if (generation.current === version) setRolls(prev => [...prev, { result, color, replay: 0 }])
        } catch {
            if (generation.current === version) setError("Não foi possível obter a rolagem oficial. Tente novamente.")
        } finally { setPending(n => n - 1) }
    }

    return <main className="mx-auto min-h-screen max-w-[1700px] space-y-5 px-4 py-8 text-white sm:px-8">
        <header className="flex flex-wrap items-end justify-between gap-4">
            <div>
                <p className="mb-1 text-xs font-bold tracking-[0.22em] text-primary uppercase">Dungeons &amp; Dicas</p>
                <h1 className="text-3xl font-bold">Laboratório de dados 3D</h1>
                <p className="mt-1 text-sm text-white/65">Um resultado do servidor, três simulações. Compare as faces e o movimento.</p>
            </div>
            <GlassSelector<Engine | "all"> value={engine} layoutId="lab-engine" size="sm" className="flex-wrap"
                onChange={v => !Array.isArray(v) && setEngine(v)} options={[{ value: "all", label: "Comparar", activeColor: "bg-primary" }, ...engineIds.map(value => ({ value, label: engines[value], activeColor: "bg-primary" }))]} />
        </header>

        <GlassCard animate={false} className="space-y-4 p-4">
            <div className="flex flex-wrap items-center gap-3">
                <GlassSelector<Preset> value={preset} layoutId="lab-dice" size="sm" className="flex-wrap"
                    options={presets.map(value => ({ value, label: value, activeColor: "bg-primary" }))} onChange={v => !Array.isArray(v) && setPreset(v)} />
                {preset !== "Misto" && preset !== "Orientação" && <GlassNumberInput className="w-32" label="Quantidade" value={quantity} min={1} max={12} allowEmpty={false} onChange={n => setQuantity(n || 1)} />}
                <GlassNumberInput className="w-32" label="Modificador" value={modifier} min={-100} max={100} allowEmpty={false} onChange={n => setModifier(n || 0)} />
                {allowMode && <div className="max-w-full overflow-x-auto"><DiceModeSelector value={mode} onChange={setMode} /></div>}
            </div>
            <div className="flex flex-wrap items-center gap-3">
                <div className="flex gap-2" role="group" aria-label="Cor do próximo lançamento">
                    {Object.entries(palette).map(([name, hex]) => <button key={name} title={name} aria-label={name} aria-pressed={color === hex} onClick={() => setColor(hex)}
                        style={{ background: hex }} className="size-7 rounded-full border border-white/30 aria-pressed:ring-2 aria-pressed:ring-white aria-pressed:ring-offset-2 aria-pressed:ring-offset-black" />)}
                </div>
                <GlassButton className="gap-2 bg-primary text-primary-foreground hover:bg-primary/85" onClick={launch} disabled={pending >= 5}>
                    <Dices size={18} /> Lançar {terms.map(t => `${t.quantity}${t.dice}`).join(" + ")}
                </GlassButton>
                <GlassButton disabled={!last} onClick={() => setRolls(prev => prev.map(row => row === last ? { ...row, replay: row.replay + 1 } : row))}>
                    <RotateCcw size={15} className="mr-2" /> Repetir animação
                </GlassButton>
                <GlassButton disabled={!last && !pending} variant="ghost" onClick={() => { generation.current++; setRolls([]); setError("") }}>Limpar</GlassButton>
                {pending > 0 && <span role="status" className="text-sm">Aguardando o servidor ({pending})…</span>}
                {error && <span role="alert" className="text-rose-300">{error}</span>}
            </div>
        </GlassCard>

        <div className="flex flex-wrap items-center gap-3">
            <GlassSelector<LabBackground> value={background} layoutId="lab-background" size="sm" onChange={v => !Array.isArray(v) && setBackground(v)}
                options={(["Pedra", "Escuro", "Claro"] as const).map(value => ({ value, label: value, activeColor: "bg-primary" }))} />
            <GlassSelector<LabSize> value={size} layoutId="lab-size" size="sm" onChange={v => !Array.isArray(v) && setSize(v)}
                options={(["Livre", "Compacto", "Expandido"] as const).map(value => ({ value, label: value, activeColor: "bg-primary" }))} />
            <GlassButton size="sm" variant="outline" aria-pressed={sounds} className="gap-2" onClick={() => setSounds(!sounds)}>
                {sounds ? <Volume2 size={16} /> : <VolumeX size={16} />} Som {sounds ? "ligado" : "desligado"}
            </GlassButton>
        </div>
        <div className={engine === "all" ? "grid gap-3 lg:grid-cols-3" : "grid gap-3"}>
            {(engine === "all" ? engineIds : [engine]).map(id => <DiceLabSurface key={id} engine={id} background={background} size={size} rolls={rolls} sounds={sounds} />)}
        </div>
        <p className="text-xs text-white/60">Os quadros por segundo refletem a página inteira. Para medir um motor, selecione apenas ele. Trocar o som reinicia os palcos e repete as animações.</p>
        <h2 className="text-lg font-semibold">Resultados oficiais</h2>
        {!rolls.length && <p className="text-sm text-white/60">Escolha uma cor e lance os dados. Para testar a simultaneidade, lance de novo antes de pararem.</p>}
        {rolls.map(({result, color}, index) => <div key={result.rollId} className="flex flex-wrap items-center gap-3 rounded-xl border-l-4 bg-white/5 px-4 py-3" style={{ borderColor: color }}>
            <span className="text-sm text-white/70">#{index + 1}</span>
            <DiceResultTooltip roll={result} className="text-2xl font-bold">{result.total}</DiceResultTooltip>
            <span>{result.terms.map(t => `${t.quantity}${t.dice} [${t.results.join(", ")}]`).join(" + ")} {result.modifier < 0 ? "−" : "+"} {Math.abs(result.modifier)}</span>
            {result.selectedD20?.discarded !== undefined && <span className="text-sm text-white/70">{result.mode === "advantage" ? "Vantagem" : "Desvantagem"} · Mantido {result.selectedD20.kept} · Descartado {result.selectedD20.discarded}</span>}
            <GlassButton size="sm" variant="outline" className="ml-auto gap-2" onClick={() => setRolls(prev => prev.filter(row => row.result.rollId !== result.rollId))}><Trash2 size={14} /> Retirar #{index + 1}</GlassButton>
        </div>)}
    </main>
}
