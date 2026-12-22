"use client"

import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode } from "react"
import Fuse, { type FuseOptionKey } from "fuse.js"
import { AnimatePresence, motion } from "framer-motion"
import { Check, Loader2, Search } from "lucide-react"
import { Input } from "@/components/ui/opex/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/opex/popover"
import { cn } from "@/lib/utils"

const MAX_VISIBLE = 100

/** Rola só a lista (nunca a página) até a opção ficar visível. */
function revealOption(option: Element | null | undefined) {
    const row = option?.closest("li")
    const list = row?.parentElement
    if (!row || !list) return
    if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop
    else if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight
}

export interface SearchPickerProps<T> {
    /** Elemento que abre a busca (botão ou campo); recebe o estado aberto/fechado do popover. */
    trigger: ReactElement
    items: readonly T[]
    getKey: (item: T) => string
    /** Conteúdo da opção (foto, nome, preço...). */
    renderItem: (item: T) => ReactNode
    onPick: (item: T) => void
    /**
     * Busca LOCAL (fuse.js, tolera erro de digitação) nestes campos. Sem `searchKeys`, a lista não é
     * filtrada aqui: use `onSearchChange` para buscar no servidor.
     */
    searchKeys?: FuseOptionKey<T>[]
    /** Filtro local próprio (ex.: trecho sem acento), no lugar da busca tolerante do fuse.js. */
    filterItems?: (items: readonly T[], term: string) => T[]
    /**
     * Ordena as opções ANTES da busca (ex.: repositórios usados recentemente primeiro). Sem termo,
     * essa é a ordem da lista; com termo, o fuse.js reordena por relevância e a ordenação de entrada
     * decide os empates. Memoize a função para não recriar o índice a cada render.
     */
    orderItems?: (items: readonly T[]) => T[]
    onSearchChange?: (term: string) => void
    onOpenChange?: (open: boolean) => void
    /**
     * Ao fechar, recebe o evento de restauração de foco no gatilho. Ex.: quem escolheu um item e vai
     * devolver o foco para outro campo chama `event.preventDefault()` para o gatilho não retomá-lo.
     */
    onCloseAutoFocus?: (event: Event) => void
    /** Motivo do bloqueio (vira dica da opção) ou `false` quando a opção pode ser escolhida. */
    disabledReason?: (item: T) => string | false
    loading?: boolean
    fetching?: boolean
    disabled?: boolean
    placeholder?: string
    searchLabel: string
    listLabel: string
    emptyText: string
    emptySearchText: string
    loadingText?: string
    align?: "start" | "center" | "end"
    /** Popover na largura do gatilho (campo de largura total) em vez de largura fixa. */
    matchTriggerWidth?: boolean
    /** Conteúdo fixo abaixo da lista (ex.: link "Ver todas"). */
    footer?: ReactNode
    /** Opção atual do campo (`null` = nenhuma): recebe o ícone de escolhida e a lista abre nela. */
    selectedKey?: string | null
    /** Teto de opções na lista (padrão 100). */
    maxVisible?: number
    /** Trava o resto da tela enquanto aberto; necessário para a lista rolar dentro de um Dialog. */
    modal?: boolean
    /** Classe do popover (largura). */
    contentClassName?: string
}

/**
 * Busca com lista em popover para escolher UM item de uma lista grande (produto, oferta, item da
 * oferta): campo de busca, opções ricas com entrada/saída animadas, ↑/↓ + Enter para escolher e
 * Esc para fechar. Fecha e limpa a busca ao escolher. A ordem das opções é a recebida, salvo
 * `orderItems` (ex.: uso recente).
 */
export function SearchPicker<T>({
    trigger,
    items,
    getKey,
    renderItem,
    onPick,
    searchKeys,
    filterItems,
    orderItems,
    onSearchChange,
    onOpenChange,
    onCloseAutoFocus,
    disabledReason,
    loading,
    fetching,
    disabled,
    placeholder = "Buscar...",
    searchLabel,
    listLabel,
    emptyText,
    emptySearchText,
    loadingText = "Carregando…",
    align = "start",
    matchTriggerWidth,
    footer,
    selectedKey,
    maxVisible = MAX_VISIBLE,
    modal,
    contentClassName,
}: SearchPickerProps<T>) {
    const listId = useId()
    const [open, setOpen] = useState(false)
    const [term, setTerm] = useState("")
    const [active, setActive] = useState(-1)
    const triggerRef = useRef<HTMLButtonElement>(null)
    const contentRef = useRef<HTMLDivElement>(null)
    const listRef = useCallback((list: HTMLUListElement | null) => revealOption(list?.querySelector('[aria-selected="true"]')), [])
    const ordered = useMemo(() => (orderItems ? orderItems(items) : items), [items, orderItems])
    const fuse = useMemo(() => (searchKeys ? new Fuse([...ordered], { keys: searchKeys, threshold: 0.35, ignoreLocation: true }) : null), [ordered, searchKeys])
    const query = term.trim()
    const visible = useMemo(() => {
        if (filterItems) return filterItems(ordered, query).slice(0, maxVisible)
        return (fuse && query ? fuse.search(query).map((result) => result.item) : [...ordered]).slice(0, maxVisible)
    }, [filterItems, fuse, maxVisible, ordered, query])

    const changeTerm = (next: string) => {
        setTerm(next)
        setActive(-1)
        onSearchChange?.(next)
    }
    const changeOpen = (next: boolean) => {
        setOpen(next)
        if (!next) changeTerm("")
        setActive(next && selectedKey != null ? visible.findIndex((item) => getKey(item) === selectedKey) : -1)
        onOpenChange?.(next)
    }
    // O Radix escuta o clique fora no `document`, na subida do evento, e as janelas Glass (portais no `body`)
    // interrompem essa subida: sem a captura, clicar dentro da janela não fecharia a lista.
    const changeOpenRef = useRef(changeOpen)
    useEffect(() => {
        changeOpenRef.current = changeOpen
    })
    useEffect(() => {
        if (!open) return
        const closeOutside = (event: PointerEvent) => {
            const target = event.target
            if (!(target instanceof Node) || contentRef.current?.contains(target) || triggerRef.current?.contains(target)) return
            changeOpenRef.current(false)
        }
        document.addEventListener("pointerdown", closeOutside, true)
        return () => document.removeEventListener("pointerdown", closeOutside, true)
    }, [open])
    const pick = (item: T) => {
        if (disabledReason?.(item)) return
        onPick(item)
        changeOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
        if (event.nativeEvent.isComposing || loading || fetching || disabled) return
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault()
            if (visible.length === 0) return
            const step = event.key === "ArrowDown" ? 1 : -1
            const next = active < 0 && step < 0 ? visible.length - 1 : (active + step + visible.length) % visible.length
            setActive(next)
            revealOption(document.getElementById(optionDomId(next)))
        } else if (event.key === "Enter") {
            event.preventDefault()
            const available = visible.filter((item) => !disabledReason?.(item))
            const item = visible[active] ?? (query || available.length === 1 ? available[0] : undefined)
            if (item) pick(item)
        }
    }
    const optionDomId = (index: number) => `${listId}-opt-${index}`

    return (
        <Popover open={open} onOpenChange={changeOpen} modal={modal}>
            <PopoverTrigger ref={triggerRef} asChild disabled={disabled}>
                {trigger}
            </PopoverTrigger>
            <PopoverContent ref={contentRef} align={align} onCloseAutoFocus={onCloseAutoFocus} className={cn("p-0", matchTriggerWidth ? "w-[var(--radix-popover-trigger-width)] min-w-[min(420px,calc(100vw-2rem))]" : "w-[min(420px,calc(100vw-2rem))]", contentClassName)}>
                <div className="flex items-center gap-2 border-b px-3">
                    <Search className="h-4 w-4 text-muted-foreground" aria-hidden />
                    <Input
                        value={term}
                        onChange={(event) => changeTerm(event.target.value)}
                        onKeyDown={onKeyDown}
                        placeholder={placeholder}
                        className="border-0 px-0 shadow-none focus-visible:ring-0"
                        aria-label={searchLabel}
                        aria-controls={listId}
                        aria-activedescendant={active >= 0 ? optionDomId(active) : undefined}
                        autoFocus
                    />
                    {fetching && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-hidden />}
                </div>
                <ul ref={listRef} id={listId} className="relative max-h-[min(18rem,calc(var(--radix-popover-content-available-height,100vh)-3rem))] overflow-y-auto p-1" role="listbox" aria-label={listLabel}>
                    <AnimatePresence initial={false}>
                        {visible.map((item, index) => {
                            const selected = selectedKey != null && getKey(item) === selectedKey
                            const reason = disabledReason?.(item) || undefined
                            return (
                                <motion.li key={getKey(item)} layout="position" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.12 }}>
                                    <button
                                        type="button"
                                        id={optionDomId(index)}
                                        role="option"
                                        aria-selected={selectedKey === undefined ? index === active : selected}
                                        aria-disabled={reason ? true : undefined}
                                        disabled={Boolean(reason)}
                                        title={reason}
                                        onMouseEnter={() => setActive(index)}
                                        onClick={() => pick(item)}
                                        className={cn(
                                            "flex w-full items-center gap-3 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-muted",
                                            index === active && "bg-muted",
                                            reason && "cursor-not-allowed opacity-50 hover:bg-transparent",
                                        )}
                                    >
                                        {renderItem(item)}
                                        {selected && <Check className="h-4 w-4 shrink-0 text-primary" aria-hidden />}
                                    </button>
                                </motion.li>
                            )
                        })}
                    </AnimatePresence>
                    {!loading && visible.length === 0 && <li className="px-2 py-6 text-center text-sm text-muted-foreground">{query ? emptySearchText : emptyText}</li>}
                    {loading && <li className="px-2 py-6 text-center text-sm text-muted-foreground">{loadingText}</li>}
                </ul>
                {footer && <div className="border-t p-1">{footer}</div>}
            </PopoverContent>
        </Popover>
    )
}
