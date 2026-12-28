import { useEffect, useId, useRef, useState } from "react"
import { ChevronsDown, ChevronsUp, Dices, Dumbbell, Eye, EyeOff, Loader2, Lock, Minus, Plus, ShieldCheck, SlidersHorizontal, Sparkles, Users, X } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { Checkbox } from "@/core/ui/checkbox"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import type { DiceRollMode } from "@/features/dice-roller/types"
import { SKILL_ATTRIBUTE_MAP } from "@/features/character-sheets/utils/dnd-calculations"
import { abilities } from "../../combat/rolls"
import { checkKinds, MAX_CHECK_PARTS, MAX_REASON, MAX_TARGETS, type CheckKind, type CheckOpen } from "../../checks/schema"
import { modeLabels } from "../../checks/presentation"
import type { Visibility } from "../../dice/schema"
import { IconOptions, SwitchRow, TextField, WindowFooter, WindowSection, WindowState, type IconOption } from "../window"

export type CheckCandidate = { id: string; name: string; player: string }
type Part = { id: number; label: string; value: string }
const choices: Record<CheckKind, [string, string][]> = {
    skill: Object.keys(SKILL_ATTRIBUTE_MAP)
        .sort((a, b) => a.localeCompare(b))
        .map((name) => [name, name]),
    ability: Object.entries(abilities),
    save: Object.entries(abilities),
}
const kinds: IconOption<CheckKind>[] = [
    { value: "skill", label: checkKinds.skill, Icon: Sparkles },
    { value: "ability", label: checkKinds.ability, Icon: Dumbbell },
    { value: "save", label: checkKinds.save, Icon: ShieldCheck },
]
const modes: IconOption<DiceRollMode>[] = [
    { value: "disadvantage", label: modeLabels.disadvantage, Icon: ChevronsDown },
    { value: "normal", label: modeLabels.normal, Icon: Minus },
    { value: "advantage", label: modeLabels.advantage, Icon: ChevronsUp },
]
const audiences: IconOption<Visibility>[] = [
    { value: "public", label: "Pública", Icon: Eye },
    { value: "private", label: "Privada", Icon: Lock },
    { value: "secret", label: "Secreta", Icon: EyeOff },
]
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
    preset,
}: {
    candidates: CheckCandidate[]
    disabled: boolean
    /** Personagem que chega marcado, no lugar dos anteriores. Os outros campos continuam como estão. */
    preset?: { id: string; turn: number }
    submit: (input: Omit<CheckOpen, "operation">) => Promise<boolean>
}) {
    const id = useId()
    const [picked, pick] = useState<string[]>(preset ? [preset.id] : []),
        [kind, setKind] = useState<CheckKind>("skill"),
        [choice, choose] = useState("Percepção"),
        [mode, setMode] = useState<DiceRollMode>("normal"),
        [visibility, show] = useState<Visibility>("public"),
        [parts, setParts] = useState<Part[]>([]),
        [dc, setDc] = useState(""),
        [showDc, reveal] = useState(false),
        [reason, explain] = useState(""),
        [sending, wait] = useState(false),
        [refused, refuse] = useState(false)
    const [shown, remember] = useState(preset?.turn)
    if (preset && shown !== preset.turn) {
        remember(preset.turn)
        pick([preset.id])
        refuse(false)
    }
    const turn = useRef(preset?.turn)
    useEffect(() => {
        turn.current = preset?.turn ?? turn.current
    })
    // Uma ficha pode sair da lista com o formulário aberto.
    const characters = picked.filter((p) => candidates.some((c) => c.id === p))
    const modifierParts = parts.map((p, i) => ({ label: p.label.trim() || `Modificador ${i + 1}`, value: whole(p.value, -100, 100) || 0 }))
    const badDc = !!dc.trim() && whole(dc, 1, 99) === undefined
    const error = !characters.length
        ? "Escolha pelo menos um personagem."
        : characters.length > MAX_TARGETS
          ? `Escolha até ${MAX_TARGETS} personagens.`
          : modifierParts.some((p) => !p.value)
            ? "Confira o valor dos modificadores."
            : badDc
              ? "Confira a CD."
              : ""
    const all = candidates.length > 1 && candidates.every((c) => characters.includes(c.id))
    async function send() {
        if (error || sending) return
        wait(true)
        refuse(false)
        const sent = turn.current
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
        // O formulário já é de outro pedido: a resposta deste não mexe nele.
        if (sent !== turn.current) return
        refuse(!accepted)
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
            className="@container flex grow flex-col gap-3"
            onSubmit={(e) => {
                e.preventDefault()
                void send()
            }}
        >
            <WindowSection
                title="Quem vai rolar"
                Icon={Users}
                aside={!!candidates.length && <span className="text-xs text-muted-foreground">{`${characters.length} de ${candidates.length}`}</span>}
            >
                {candidates.length > 1 && (
                    <div className="flex items-center gap-2 text-xs font-semibold">
                        <Checkbox id={`${id}-all`} checked={all} onCheckedChange={(v) => pick(v ? candidates.map((c) => c.id) : [])} />
                        <label htmlFor={`${id}-all`} className="cursor-pointer">
                            Todos
                        </label>
                    </div>
                )}
                {candidates.length ? (
                    <div className="grid gap-1.5 @sm:grid-cols-2">
                        {candidates.map((c) => (
                            <label
                                key={c.id}
                                htmlFor={`${id}-${c.id}`}
                                className="flex min-h-10 min-w-0 cursor-pointer items-center gap-2 rounded-lg border border-white/10 bg-black/20 px-2.5 py-1.5 text-xs hover:border-white/25 has-[:checked]:border-primary has-[:checked]:bg-primary/20"
                            >
                                <Checkbox
                                    id={`${id}-${c.id}`}
                                    checked={characters.includes(c.id)}
                                    onCheckedChange={(v) => pick((prev) => (v ? [...new Set([...prev, c.id])] : prev.filter((p) => p !== c.id)))}
                                />
                                <span className="min-w-0 break-words leading-tight">
                                    <span className="font-semibold">{c.name}</span>
                                    <span className="block text-muted-foreground">{c.player}</span>
                                </span>
                            </label>
                        ))}
                    </div>
                ) : (
                    <WindowState
                        empty={{ icon: Users, title: "Nenhum personagem ativo", description: "Um jogador precisa ter um personagem ativo na campanha para rolar." }}
                    />
                )}
            </WindowSection>
            <WindowSection title="Qual teste" Icon={Dices}>
                <IconOptions<CheckKind>
                    label="Tipo de teste"
                    value={kind}
                    onChange={(next) => {
                        setKind(next)
                        if (!choices[next].some(([key]) => key === choice)) choose(choices[next][0][0])
                    }}
                    options={kinds}
                />
                <Select value={choice} onValueChange={choose}>
                    <SelectTrigger aria-label={checkKinds[kind]}>
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        {choices[kind].map(([value, label]) => (
                            <SelectItem key={value} value={value}>
                                {label}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            </WindowSection>
            <WindowSection title="Vantagem e visibilidade" Icon={Eye}>
                <IconOptions<DiceRollMode> label="Vantagem" value={mode} onChange={setMode} options={modes} />
                <div className="space-y-1.5">
                    <IconOptions<Visibility> label="Quem vê o resultado" value={visibility} onChange={show} options={audiences} />
                    <p className="text-xs text-muted-foreground">{audience[visibility]}</p>
                </div>
            </WindowSection>
            <WindowSection title="Opcionais" Icon={SlidersHorizontal}>
                {parts.map((p, i) => {
                    const change = (patch: Partial<Part>) => setParts((prev) => prev.map((old) => (old.id === p.id ? { ...old, ...patch } : old)))
                    const wrong = !!p.value && !whole(p.value, -100, 100)
                    return (
                        <div key={p.id} className="space-y-1">
                            <div className="flex items-center gap-2">
                                <Input
                                    aria-label={`Nome do modificador ${i + 1}`}
                                    placeholder={`Modificador ${i + 1}`}
                                    maxLength={60}
                                    value={p.label}
                                    onChange={(e) => change({ label: e.target.value })}
                                />
                                <Input
                                    aria-label={`Valor do modificador ${i + 1}`}
                                    aria-invalid={wrong}
                                    aria-describedby={wrong ? `${id}-part-${p.id}` : undefined}
                                    placeholder="+2"
                                    type="number"
                                    min={-100}
                                    max={100}
                                    step={1}
                                    className={`w-20 shrink-0 ${wrong ? "border-red-400" : ""}`}
                                    value={p.value}
                                    onChange={(e) => change({ value: e.target.value })}
                                />
                                <Button
                                    type="button"
                                    size="icon"
                                    variant="ghost"
                                    className="shrink-0"
                                    aria-label={`Remover modificador ${i + 1}`}
                                    onClick={() => setParts((prev) => prev.filter((old) => old.id !== p.id))}
                                >
                                    <X />
                                </Button>
                            </div>
                            {wrong && (
                                <p id={`${id}-part-${p.id}`} role="alert" className="text-xs text-red-300">
                                    Use um número inteiro de −100 a +100, diferente de zero.
                                </p>
                            )}
                        </div>
                    )
                })}
                <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={parts.length >= MAX_CHECK_PARTS}
                    onClick={() => setParts((prev) => [...prev, { id: (prev.at(-1)?.id ?? 0) + 1, label: "", value: "" }])}
                >
                    <Plus /> Modificador
                </Button>
                <div className="grid items-start gap-3 @sm:grid-cols-[8rem_1fr]">
                    <TextField
                        label="CD (opcional)"
                        type="number"
                        min={1}
                        max={99}
                        step={1}
                        value={dc}
                        error={badDc ? "De 1 a 99, sem decimais." : undefined}
                        onChange={(e) => setDc(e.target.value)}
                    />
                    <div className="@sm:pt-6">
                        <SwitchRow
                            label="Mostrar a CD ao jogador"
                            hint={dc.trim() && !showDc ? "Ele não saberá que existe uma CD." : undefined}
                            value={showDc && !!dc.trim()}
                            disabled={!dc.trim()}
                            set={reveal}
                        />
                    </div>
                </div>
                <TextField
                    label="Motivo (opcional)"
                    hint="O jogador vê o motivo e o nome dos modificadores."
                    maxLength={MAX_REASON}
                    value={reason}
                    onChange={(e) => explain(e.target.value)}
                />
            </WindowSection>
            <WindowFooter
                sticky
                status={
                    refused ? (
                        <span className="text-red-300">O pedido não foi aceito. Nada foi apagado.</span>
                    ) : disabled ? (
                        "Aguardando a conexão com a mesa."
                    ) : candidates.length ? (
                        error
                    ) : (
                        ""
                    )
                }
            >
                {/* Continua ativo durante o envio, para não perder o foco: `send` ignora o segundo clique. */}
                <Button type="submit" size="sm" disabled={disabled || !!error} aria-busy={sending}>
                    {sending ? <Loader2 className="animate-spin" aria-hidden /> : <Dices aria-hidden />}
                    {sending ? "Enviando…" : "Pedir teste"}
                </Button>
            </WindowFooter>
        </form>
    )
}
