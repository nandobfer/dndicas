import { createContext, useContext, useId, useState, type ComponentProps, type KeyboardEvent, type ReactNode } from "react"
import { Check, Pipette, Search, type LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { Label } from "@/components/ui/opex/label"
import { Slider } from "@/components/ui/opex/slider"
import { cn } from "@/core/utils"

const number = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 })
/** Verdadeiro na janela do token, a referência do padrão: `UnitField` e `SwitchRow` mantêm a cor e a interação dela. */
export const TokenFields = createContext(false)

export const percent = (value: number) => `${Math.round(value * 100)}%`

export const pixels = (value: number) => `${number.format(value)} px`

function outside(text: string, min?: number, max?: number) {
    const n = text === "" ? NaN : +text
    if (Number.isNaN(n)) return "Informe um número."
    if (min !== undefined && max !== undefined && (n < min || n > max)) return `De ${number.format(min)} a ${number.format(max)}.`
    if (min !== undefined && n < min) return `No mínimo ${number.format(min)}.`
    if (max !== undefined && n > max) return `No máximo ${number.format(max)}.`
    return ""
}

/**
 * Campo numérico com a unidade sempre à vista. Vazio vira `NaN`, que a validação recusa com mensagem.
 * Com `commit="blur"`, o valor só sai ao deixar o campo ou no Enter, e uma mudança recebida durante a digitação não a
 * apaga. Se `set` devolver uma promessa, o texto digitado fica à vista até ela terminar.
 */
export function UnitField({
    label,
    name,
    unit,
    value,
    set,
    error,
    step = "any",
    min,
    max,
    disabled,
    hint,
    commit = "change",
}: {
    label: string
    /** Nome acessível, quando o rótulo à vista não basta fora do grupo. */
    name?: string
    unit: string
    value: number
    set: (v: number) => unknown
    error?: string
    step?: number | "any"
    min?: number
    max?: number
    disabled?: boolean
    hint?: string
    commit?: "change" | "blur"
}) {
    const id = useId(),
        original = useContext(TokenFields),
        late = commit === "blur"
    const [text, type] = useState<string>(),
        [refused, refuse] = useState("")
    const message = error ?? (refused || undefined)
    function send() {
        if (!late || text === undefined) return
        const problem = outside(text, min, max)
        if (problem) return refuse(problem)
        const clear = () => type((now) => (now === text ? undefined : now))
        const sent = +text === value ? undefined : set(+text)
        if (sent instanceof Promise) void sent.then(clear, clear)
        else clear()
    }
    return (
        <div className="min-w-0 space-y-1">
            <Label htmlFor={id} className="text-xs font-semibold">
                {label}
            </Label>
            <div className="relative">
                <Input
                    id={id}
                    aria-label={name}
                    type="number"
                    step={step}
                    min={min}
                    max={max}
                    disabled={disabled}
                    value={text ?? (Number.isNaN(value) ? "" : value)}
                    aria-invalid={!!message}
                    aria-describedby={[`${id}-unit`, message && `${id}-error`, hint && `${id}-hint`].filter(Boolean).join(" ")}
                    className={`pr-14 ${message ? (original ? "border-destructive" : "border-red-400") : ""}`}
                    onChange={(e) => {
                        const { value } = e.target
                        if (late) {
                            type(value)
                            refuse("")
                        } else set(value === "" ? NaN : +value)
                    }}
                    onBlur={late ? send : undefined}
                    onKeyDown={
                        late
                            ? (e) => {
                                  if (e.key !== "Enter") return
                                  e.preventDefault()
                                  send()
                              }
                            : undefined
                    }
                />
                <span
                    id={`${id}-unit`}
                    className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted-foreground"
                >
                    {unit}
                </span>
            </div>
            {hint && (
                <p id={`${id}-hint`} className="text-xs text-muted-foreground">
                    {hint}
                </p>
            )}
            {message && (
                <p id={`${id}-error`} role="alert" className={`text-xs ${original ? "text-destructive" : "text-red-300"}`}>
                    {message}
                </p>
            )}
        </div>
    )
}

/** Campo de texto com rótulo, ajuda e erro ligados a ele. */
export function TextField({
    label,
    hint,
    error,
    className,
    ...input
}: { label: string; hint?: ReactNode; error?: string } & Omit<ComponentProps<typeof Input>, "id">) {
    const id = useId()
    return (
        <div className="min-w-0 space-y-1">
            <Label htmlFor={id} className="text-xs font-semibold">
                {label}
            </Label>
            <Input
                {...input}
                id={id}
                aria-invalid={!!error}
                aria-describedby={[hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined}
                className={cn(error && "border-red-400", className)}
            />
            {hint && (
                <p id={`${id}-hint`} className="text-xs text-muted-foreground">
                    {hint}
                </p>
            )}
            {error && (
                <p id={`${id}-error`} role="alert" className="text-xs text-red-300">
                    {error}
                </p>
            )}
        </div>
    )
}

/** Busca de uma lista já carregada: filtra enquanto se digita. */
export function SearchField({ label, value, set }: { label: string; value: string; set: (v: string) => void }) {
    return (
        <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input type="search" aria-label={label} placeholder={label} className="pl-8" value={value} onChange={(e) => set(e.target.value)} />
        </div>
    )
}

/** Rótulo, controle deslizante e valor com unidade. Com `commit="end"`, só envia ao soltar. */
export function SliderField({
    label,
    name = label,
    value,
    set,
    min = 0,
    max = 1,
    step = 0.05,
    format = percent,
    disabled,
    commit = "change",
    children,
}: {
    label: string
    /** Nome acessível, quando o rótulo à vista depende do grupo. */
    name?: string
    value: number
    set: (v: number) => void
    min?: number
    max?: number
    step?: number
    format?: (v: number) => string
    disabled?: boolean
    commit?: "change" | "end"
    /** Ação ao lado do valor, como o botão de mudo. */
    children?: ReactNode
}) {
    const [moving, move] = useState<number>()
    const shown = moving ?? value
    const end = () => {
        if (moving === undefined) return
        if (moving !== value) set(moving)
        move(undefined)
    }
    return (
        <div className="space-y-1.5" onPointerUp={end} onLostPointerCapture={end} onKeyUp={end} onBlur={end}>
            <div className="flex items-center gap-2 text-xs">
                <span className="mr-auto min-w-0 font-semibold">{label}</span>
                <span className="tabular-nums text-muted-foreground">{format(shown)}</span>
                {children}
            </div>
            <Slider
                aria-label={name}
                value={shown}
                min={min}
                max={max}
                step={step}
                disabled={disabled}
                formatValue={format}
                onChange={commit === "end" ? move : set}
            />
        </div>
    )
}

/** Ajuste rápido no controle e valor exato no campo, para o que cai entre dois passos. O campo envia ao sair ou no Enter. */
export function ExactSliderField({
    unit,
    scale = 1,
    set,
    ...slider
}: Omit<ComponentProps<typeof SliderField>, "children"> & {
    unit: string
    /** Quantas unidades do campo valem 1 no valor salvo: 100 para porcentagem. */
    scale?: number
}) {
    const { label, name = label, value, min = 0, max = 1, disabled } = slider
    const shown = (v: number) => +(v * scale).toFixed(4)
    return (
        <div className="grid grid-cols-[minmax(0,1fr)_8rem] items-end gap-3">
            <SliderField {...slider} set={set} />
            <UnitField
                label="Valor exato"
                name={`${name}: valor exato`}
                unit={unit}
                min={shown(min)}
                max={shown(max)}
                commit="blur"
                disabled={disabled}
                value={shown(value)}
                set={(v) => set(+(v / scale).toFixed(6))}
            />
        </div>
    )
}

const palette = [
    ["#ffffff", "Branco"],
    ["#fbbf24", "Âmbar"],
    ["#f472b6", "Rosa"],
    ["#fb7185", "Coral"],
    ["#a78bfa", "Violeta"],
    ["#60a5fa", "Azul"],
    ["#34d399", "Verde"],
    ["#22d3ee", "Ciano"],
] as const

/** Cores prontas e cor livre. A livre só é enviada ao fechar o seletor do navegador, para não gerar um comando por passo. */
export function ColorField({
    label,
    name = label,
    value,
    set,
    colors = palette,
    disabled,
    commit = "change",
}: {
    label: string
    name?: string
    value: string
    set: (v: string) => void
    colors?: readonly (readonly [string, string])[]
    disabled?: boolean
    commit?: "change" | "blur"
}) {
    const id = useId(),
        [picked, pick] = useState<string>()
    const shown = picked ?? value,
        custom = !colors.some(([color]) => color === shown.toLowerCase())
    return (
        <div role="group" aria-labelledby={id} className="space-y-1.5">
            <span id={id} className="block text-xs font-semibold">
                {label}
            </span>
            <div className="flex flex-wrap items-center gap-2">
                {colors.map(([color, title]) => (
                    <button
                        key={color}
                        type="button"
                        title={title}
                        aria-label={`Cor ${title.toLowerCase()}`}
                        aria-pressed={color === shown.toLowerCase()}
                        disabled={disabled}
                        className="grid size-7 place-items-center rounded-full border border-white/40 text-black outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:opacity-50 aria-pressed:ring-2 aria-pressed:ring-primary aria-pressed:ring-offset-2 aria-pressed:ring-offset-background"
                        style={{ background: color }}
                        onClick={() => set(color)}
                    >
                        {color === shown.toLowerCase() && <Check className="size-3.5" aria-hidden />}
                    </button>
                ))}
                <label
                    data-touch-target
                    title="Cor personalizada"
                    className={cn(
                        "relative flex h-7 cursor-pointer items-center gap-1.5 rounded-full border border-white/40 px-2.5 text-xs focus-within:ring-2 focus-within:ring-ring",
                        custom && "ring-2 ring-primary ring-offset-2 ring-offset-background",
                        disabled && "pointer-events-none opacity-50",
                    )}
                >
                    <Pipette className="size-3.5" aria-hidden />
                    <span className="size-3.5 rounded-full border border-white/40" style={{ background: shown }} aria-hidden />
                    <span aria-hidden>Outra</span>
                    <input
                        type="color"
                        aria-label={name === label ? `${label} personalizada` : name}
                        className="absolute inset-0 cursor-pointer opacity-0"
                        disabled={disabled}
                        value={shown}
                        onChange={(e) => (commit === "blur" ? pick(e.target.value) : set(e.target.value))}
                        onBlur={() => {
                            if (picked && picked !== value) set(picked)
                            pick(undefined)
                        }}
                    />
                </label>
            </div>
        </div>
    )
}

export type IconOption<T extends string> = { value: T; label: string; Icon: LucideIcon; title?: string; disabled?: boolean }

/** Opções visuais com ícone e texto, em grade que se reorganiza conforme a largura da janela. */
export function IconOptions<T extends string>({
    label,
    options,
    value,
    onChange,
    disabled,
    className,
}: {
    label: string
    options: readonly IconOption<T>[]
    value?: T
    onChange: (value: T) => void
    disabled?: boolean
    className?: string
}) {
    // Setas e Home/End andam entre as opções sem escolher: escolher pode trocar de ferramenta ou enviar um comando.
    const walk = (e: KeyboardEvent<HTMLDivElement>) => {
        const all = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")],
            at = all.indexOf(e.target as HTMLButtonElement)
        const to = { ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at - 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[e.key]
        if (to === undefined || at < 0) return
        e.preventDefault()
        e.stopPropagation()
        all[(to + all.length) % all.length].focus()
    }
    return (
        <div
            role="group"
            aria-label={label}
            onKeyDown={walk}
            className={cn("grid grid-cols-[repeat(auto-fit,minmax(7.5rem,1fr))] gap-1.5", className)}
        >
            {options.map(({ value: option, label, Icon, title, disabled: off }) => (
                <button
                    key={option}
                    type="button"
                    title={title}
                    aria-pressed={option === value}
                    disabled={disabled || off}
                    onClick={() => onChange(option)}
                    className="flex min-h-9 min-w-0 items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2 py-1.5 text-left text-xs font-medium outline-none transition-colors hover:border-white/25 hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 aria-pressed:border-primary aria-pressed:bg-primary/20"
                >
                    <Icon className={cn("size-4 shrink-0", option === value ? "text-primary" : "text-muted-foreground")} aria-hidden />
                    <span className="min-w-0 break-words">{label}</span>
                </button>
            ))}
        </div>
    )
}

/** Valores prontos seguidos do campo livre. */
export function PresetField({
    label,
    name = label,
    presets,
    unit,
    value,
    set,
    clear,
    ...field
}: {
    label: string
    name?: string
    presets: readonly number[]
    unit: string
    value: number
    set: (v: number) => void
    /** Valor de quem toca de novo no predefinido escolhido. */
    clear?: number
    min?: number
    max?: number
    hint?: string
    disabled?: boolean
}) {
    return (
        <div className="space-y-2">
            <div role="group" aria-label={`${label}: valores prontos`} className="flex flex-wrap gap-1.5">
                {presets.map((preset) => (
                    <Button
                        key={preset}
                        type="button"
                        size="sm"
                        variant={value === preset ? "default" : "secondary"}
                        aria-pressed={value === preset}
                        disabled={field.disabled}
                        onClick={() => set(value === preset && clear !== undefined ? clear : preset)}
                    >
                        {number.format(preset)}
                        {unit === "°" ? "°" : ` ${unit}`}
                    </Button>
                ))}
            </div>
            <UnitField label={name} unit={unit} value={value} set={set} commit="blur" {...field} />
        </div>
    )
}
