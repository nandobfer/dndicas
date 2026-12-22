import { useId, useState } from "react"
import { Plus, X } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { GlassInput } from "@/components/ui/glass-input"
import { GlassSelector } from "@/components/ui/glass-selector"
import { Checkbox } from "@/core/ui/checkbox"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import type { DiceRollMode } from "@/features/dice-roller/types"
import { SKILL_ATTRIBUTE_MAP } from "@/features/character-sheets/utils/dnd-calculations"
import { abilities } from "../../combat/rolls"
import { checkKinds, MAX_CHECK_PARTS, MAX_REASON, MAX_TARGETS, type CheckKind, type CheckOpen } from "../../checks/schema"
import { modeLabels } from "../../checks/presentation"
import type { Visibility } from "../../dice/schema"
import { visibilityOption } from "../dice/RollDestination"

export type CheckCandidate = { id: string; name: string; player: string }
type Part = { id: number; label: string; value: string }
const choices: Record<CheckKind, [string, string][]> = {
    skill: Object.keys(SKILL_ATTRIBUTE_MAP)
        .sort((a, b) => a.localeCompare(b))
        .map((name) => [name, name]),
    ability: Object.entries(abilities),
    save: Object.entries(abilities),
}
const audience: Record<Visibility, string> = {
    public: "A mesa inteira vê o resultado.",
    private: "Só você e quem rolar veem o resultado.",
    secret: "Teste às cegas: o jogador rola e só você vê o resultado.",
}
const whole = (text: string, min: number, max: number) => {
    const n = Number(text)
    return text.trim() && Number.isInteger(n) && n >= min && n <= max ? n : undefined
}

export function CheckRequestForm({
    candidates,
    disabled,
    submit,
}: {
    candidates: CheckCandidate[]
    disabled: boolean
    submit: (input: Omit<CheckOpen, "operation">) => Promise<boolean>
}) {
    const id = useId()
    const [picked, pick] = useState<string[]>([]),
        [kind, setKind] = useState<CheckKind>("skill"),
        [choice, choose] = useState("Percepção"),
        [mode, setMode] = useState<DiceRollMode>("normal"),
        [visibility, show] = useState<Visibility>("public"),
        [parts, setParts] = useState<Part[]>([]),
        [dc, setDc] = useState(""),
        [showDc, reveal] = useState(false),
        [reason, explain] = useState(""),
        [sending, wait] = useState(false)
    // Uma ficha pode sair da lista com o formulário aberto.
    const characters = picked.filter((p) => candidates.some((c) => c.id === p))
    const modifierParts = parts.map((p, i) => ({ label: p.label.trim() || `Modificador ${i + 1}`, value: whole(p.value, -100, 100) || 0 }))
    const error = !characters.length
        ? "Escolha pelo menos um personagem."
        : characters.length > MAX_TARGETS
          ? `Escolha até ${MAX_TARGETS} personagens.`
          : modifierParts.some((p) => !p.value)
            ? "Use modificadores inteiros de −100 a +100, diferentes de zero."
            : dc.trim() && whole(dc, 1, 99) === undefined
              ? "Use uma CD inteira de 1 a 99."
              : ""
    const all = candidates.length > 1 && candidates.every((c) => characters.includes(c.id))
    async function send() {
        if (error || sending) return
        wait(true)
        const accepted = await submit({
            characters,
            kind,
            choice,
            mode,
            visibility,
            modifierParts,
            ...(dc.trim() ? { dc: whole(dc, 1, 99), showDc } : {}),
            ...(reason.trim() ? { reason: reason.trim() } : {}),
        })
        wait(false)
        if (!accepted) return
        pick([])
        setParts([])
        setDc("")
        reveal(false)
        explain("")
    }
    return (
        <form
            aria-label="Pedir teste"
            className="space-y-3 rounded-2xl border border-white/10 bg-white/5 p-3"
            onSubmit={(e) => {
                e.preventDefault()
                void send()
            }}
        >
            <fieldset className="space-y-1">
                <legend className="mb-1 text-sm font-medium text-white/80">Quem vai rolar</legend>
                {candidates.length > 1 && (
                    <div className="flex items-center gap-2 text-sm font-semibold">
                        <Checkbox id={`${id}-all`} checked={all} onCheckedChange={(v) => pick(v ? candidates.map((c) => c.id) : [])} />
                        <label htmlFor={`${id}-all`}>Todos</label>
                    </div>
                )}
                <div className="grid gap-1 sm:grid-cols-2">
                    {candidates.map((c) => (
                        <div key={c.id} className="flex min-w-0 items-center gap-2 text-sm">
                            <Checkbox
                                id={`${id}-${c.id}`}
                                checked={characters.includes(c.id)}
                                onCheckedChange={(v) => pick((prev) => (v ? [...new Set([...prev, c.id])] : prev.filter((p) => p !== c.id)))}
                            />
                            <label htmlFor={`${id}-${c.id}`} className="min-w-0 truncate">
                                {c.name} <span className="text-white/60">· {c.player}</span>
                            </label>
                        </div>
                    ))}
                </div>
                {!candidates.length && <p className="text-sm text-white/70">Nenhum jogador tem personagem ativo na campanha.</p>}
            </fieldset>
            <div className="grid gap-2 sm:grid-cols-2">
                <GlassSelector<CheckKind>
                    fullWidth
                    layoutId={`${id}-kind`}
                    value={kind}
                    onChange={(v) => {
                        const next = v as CheckKind
                        setKind(next)
                        if (!choices[next].some(([key]) => key === choice)) choose(choices[next][0][0])
                    }}
                    options={(Object.keys(checkKinds) as CheckKind[]).map((value) => ({ value, label: checkKinds[value], activeColor: "bg-primary" }))}
                />
                <Select value={choice} onValueChange={choose}>
                    <SelectTrigger aria-label={checkKinds[kind]}>
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="max-h-72">
                        {choices[kind].map(([value, label]) => (
                            <SelectItem key={value} value={value}>
                                {label}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            </div>
            <GlassSelector<DiceRollMode>
                fullWidth
                layoutId={`${id}-mode`}
                value={mode}
                onChange={(v) => setMode(v as DiceRollMode)}
                options={(["disadvantage", "normal", "advantage"] as const).map((value) => ({ value, label: modeLabels[value] }))}
            />
            <div className="space-y-1">
                <GlassSelector<Visibility>
                    fullWidth
                    layoutId={`${id}-visibility`}
                    value={visibility}
                    onChange={(v) => show(v as Visibility)}
                    options={[visibilityOption("public", "Pública"), visibilityOption("private", "Privada"), visibilityOption("secret", "Secreta")]}
                />
                <p className="text-xs text-white/70">{audience[visibility]}</p>
            </div>
            <div className="space-y-2">
                {parts.map((p, i) => {
                    const change = (patch: Partial<Part>) => setParts((prev) => prev.map((old) => (old.id === p.id ? { ...old, ...patch } : old)))
                    return (
                        <div key={p.id} className="flex items-center gap-2">
                            <GlassInput
                                aria-label={`Nome do modificador ${i + 1}`}
                                placeholder={`Modificador ${i + 1}`}
                                maxLength={60}
                                value={p.label}
                                onChange={(e) => change({ label: e.target.value })}
                            />
                            <GlassInput
                                aria-label={`Valor do modificador ${i + 1}`}
                                placeholder="+2"
                                type="number"
                                min={-100}
                                max={100}
                                step={1}
                                containerClassName="w-28 shrink-0"
                                value={p.value}
                                onChange={(e) => change({ value: e.target.value })}
                            />
                            <Button
                                type="button"
                                size="icon"
                                variant="ghost"
                                aria-label={`Remover modificador ${i + 1}`}
                                onClick={() => setParts((prev) => prev.filter((old) => old.id !== p.id))}
                            >
                                <X />
                            </Button>
                        </div>
                    )
                })}
                <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={parts.length >= MAX_CHECK_PARTS}
                    onClick={() => setParts((prev) => [...prev, { id: (prev.at(-1)?.id ?? 0) + 1, label: "", value: "" }])}
                >
                    <Plus /> Modificador
                </Button>
            </div>
            <div className="flex flex-wrap items-end gap-3">
                <GlassInput
                    id={`${id}-dc`}
                    label="CD (opcional)"
                    type="number"
                    min={1}
                    max={99}
                    step={1}
                    containerClassName="w-32"
                    value={dc}
                    onChange={(e) => setDc(e.target.value)}
                />
                <div className={`flex h-10 items-center gap-2 text-sm ${dc.trim() ? "" : "opacity-50"}`}>
                    <Checkbox id={`${id}-show`} checked={showDc && !!dc.trim()} disabled={!dc.trim()} onCheckedChange={reveal} />
                    <label htmlFor={`${id}-show`}>Mostrar a CD ao jogador</label>
                </div>
            </div>
            <GlassInput
                id={`${id}-reason`}
                label="Motivo (opcional)"
                maxLength={MAX_REASON}
                value={reason}
                onChange={(e) => explain(e.target.value)}
            />
            <p className="text-xs text-white/70">
                O jogador vê o motivo e o nome dos modificadores.{dc.trim() && !showDc && " Ele não saberá que existe uma CD."}
            </p>
            <div className="flex flex-wrap items-center gap-2">
                <Button type="submit" disabled={disabled || sending || !!error}>
                    {sending ? "Enviando…" : "Pedir teste"}
                </Button>
                {error && candidates.length > 0 && <span className="text-xs text-amber-200">{error}</span>}
            </div>
        </form>
    )
}
