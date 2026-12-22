"use client"

import * as React from "react"
import { ChevronDown } from "lucide-react"
import { SearchPicker } from "@/components/ui/opex/search-picker"
import { cn } from "@/lib/utils"

/**
 * API do Select do shadcn (`Select`, `SelectTrigger`, `SelectValue`, `SelectContent`, `SelectItem`) sobre o
 * `SearchPicker`: todo seletor do app abre a lista com busca. `SelectContent` e `SelectItem` só descrevem as
 * opções, lidas dos filhos do `Select`: use-os direto no JSX (fragmentos, condições e `map` valem), nunca
 * dentro de outro componente.
 */

interface SelectItemProps {
    value: string
    disabled?: boolean
    /** Texto da busca, quando o conteúdo da opção não é texto simples. */
    textValue?: string
    children?: React.ReactNode
}

interface SelectContextValue {
    items: SelectItemProps[]
    selected: SelectItemProps | undefined
    disabled?: boolean
    contentClassName?: string
    choose: (value: string) => void
}

const SelectContext = React.createContext<SelectContextValue | null>(null)

function useSelect() {
    const context = React.useContext(SelectContext)
    if (!context) throw new Error("Use os componentes do Select dentro de <Select>.")
    return context
}

function textOf(node: React.ReactNode): string {
    if (typeof node === "string" || typeof node === "number") return String(node)
    if (Array.isArray(node)) return node.map(textOf).join("")
    return React.isValidElement<{ children?: React.ReactNode }>(node) ? textOf(node.props.children) : ""
}

const normalize = (text: string) =>
    text
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()

function filterItems(items: readonly SelectItemProps[], term: string) {
    const words = normalize(term).split(/\s+/).filter(Boolean)
    return items.filter((item) => {
        const text = normalize(item.textValue ?? textOf(item.children))
        return words.every((word) => text.includes(word))
    })
}

interface SelectProps {
    value?: string
    defaultValue?: string
    onValueChange?: (value: string) => void
    disabled?: boolean
    children?: React.ReactNode
}

function Select({ value, defaultValue, onValueChange, disabled, children }: SelectProps) {
    const [internal, setInternal] = React.useState(defaultValue)
    const current = value ?? internal
    const items: SelectItemProps[] = []
    let contentClassName: string | undefined

    const collect = (node: React.ReactNode) =>
        React.Children.forEach(node, (child) => {
            if (!React.isValidElement<{ children?: React.ReactNode }>(child)) return
            if (child.type === SelectItem) items.push(child.props as SelectItemProps)
            else {
                if (child.type === SelectContent) contentClassName = (child.props as SelectContentProps).className
                collect(child.props.children)
            }
        })
    collect(children)

    const choose = (next: string) => {
        if (next === current) return
        setInternal(next)
        onValueChange?.(next)
    }

    return (
        <SelectContext.Provider value={{ items, selected: items.find((item) => item.value === current), disabled, contentClassName, choose }}>
            {children}
        </SelectContext.Provider>
    )
}

const SelectTrigger = React.forwardRef<HTMLButtonElement, React.ComponentPropsWithoutRef<"button">>(({ className, children, disabled: ownDisabled, onKeyDown, ...props }, ref) => {
    const { items, selected, disabled: rootDisabled, contentClassName, choose } = useSelect()
    const disabled = rootDisabled || ownDisabled

    return (
        <SearchPicker
            // Por cima de janelas e diálogos com camada própria; dentro de um diálogo, `modal` mantém a rolagem da lista.
            modal
            disabled={disabled}
            items={items}
            getKey={(item) => item.value}
            selectedKey={selected?.value ?? null}
            maxVisible={Infinity}
            filterItems={filterItems}
            disabledReason={(item) => (item.disabled ? "Opção indisponível" : false)}
            renderItem={(item) => <span className="min-w-0 flex-1 break-words">{item.children}</span>}
            onPick={(item) => choose(item.value)}
            searchLabel="Buscar opção"
            listLabel={props["aria-label"] ?? "Opções"}
            emptyText="Nenhuma opção disponível"
            emptySearchText="Nenhuma opção encontrada"
            contentClassName={cn("z-[10001] w-[max(var(--radix-popover-trigger-width),14rem)] min-w-0 max-w-[calc(100vw-1rem)]", contentClassName)}
            trigger={
                <button
                    ref={ref}
                    type="button"
                    role="combobox"
                    aria-haspopup="listbox"
                    data-placeholder={selected ? undefined : ""}
                    className={cn(
                        "flex h-9 w-full items-center justify-between gap-2 whitespace-nowrap rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm transition-colors hover:border-primary/60 focus:outline-none focus-visible:ring-1 focus-visible:ring-primary data-[placeholder]:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50",
                        className,
                    )}
                    onKeyDown={(event) => {
                        onKeyDown?.(event)
                        if (event.defaultPrevented || !["Enter", " ", "ArrowDown", "ArrowUp"].includes(event.key)) return
                        event.preventDefault()
                        event.currentTarget.click()
                    }}
                    {...props}
                >
                    {children}
                    <ChevronDown className="h-4 w-4 shrink-0 opacity-50" aria-hidden />
                </button>
            }
        />
    )
})
SelectTrigger.displayName = "SelectTrigger"

function SelectValue({ placeholder, className }: { placeholder?: React.ReactNode; className?: string }) {
    const { selected } = useSelect()
    return <span className={cn("min-w-0 flex-1 truncate text-left", className)}>{selected ? selected.children : placeholder}</span>
}

interface SelectContentProps {
    className?: string
    children?: React.ReactNode
}

const SelectContent: React.FC<SelectContentProps> = () => null

const SelectItem: React.FC<SelectItemProps> = () => null

export { Select, SelectValue, SelectTrigger, SelectContent, SelectItem }
