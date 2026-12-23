"use client"

import { useState, type ComponentProps, type ReactNode } from "react"
import { useEditorState, type Editor } from "@tiptap/react"
import { AtSign, BookAudio, Bold, ChevronDown, EyeOff, FileUser, Images, Italic, LayoutGrid, Link2, List, ListChecks, ListOrdered, Lock, Minus, Plus, Quote, Redo2, Strikethrough, Table2, Undo2, type LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { GlassDropdownMenu, GlassDropdownMenuContent, GlassDropdownMenuItem, GlassDropdownMenuSeparator, GlassDropdownMenuTrigger } from "@/components/ui/glass-dropdown-menu"
import { GlassPopover, GlassPopoverContent, GlassPopoverTrigger } from "@/components/ui/glass-popover"
import { cn } from "@/lib/utils"
import { newBlockId } from "../../../journal/blocks"
import type { EmbedValue } from "./BlockNodes"

const TOOL = "inline-flex h-8 min-w-8 shrink-0 items-center justify-center gap-1 rounded-md px-1.5 text-sm text-white/70 outline-none transition-colors hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-primary/60 disabled:opacity-40 aria-pressed:bg-primary/20 aria-pressed:text-primary motion-reduce:transition-none pointer-coarse:h-11 pointer-coarse:min-w-11 [&_svg]:size-4"

function Tool({ label, icon: Icon, active, ...props }: { label: string; icon: LucideIcon; active?: boolean } & Omit<ComponentProps<"button">, "children">) {
    return (
        // O clique não tira a seleção do texto.
        <button type="button" className={TOOL} aria-label={label} title={label} aria-pressed={active} onMouseDown={(event) => event.preventDefault()} {...props}>
            <Icon aria-hidden />
        </button>
    )
}

function ToolMenu({ editor, label, trigger, children }: { editor: Editor; label: string; trigger: ReactNode; children: ReactNode }) {
    return (
        <GlassDropdownMenu>
            <GlassDropdownMenuTrigger asChild>
                <button type="button" className={TOOL} aria-label={label} title={label}>
                    {trigger}
                    <ChevronDown className="!size-3" aria-hidden />
                </button>
            </GlassDropdownMenuTrigger>
            <GlassDropdownMenuContent
                align="start"
                collisionPadding={8}
                className="z-[110] motion-reduce:animate-none"
                onCloseAutoFocus={(event) => {
                    event.preventDefault()
                    if (!document.activeElement || document.activeElement === document.body) editor.commands.focus()
                }}
            >
                {children}
            </GlassDropdownMenuContent>
        </GlassDropdownMenu>
    )
}

const withProtocol = (value: string) => (/^([a-z][a-z\d+.-]*:|[#/])/i.test(value) ? value : `https://${value}`)

function LinkTool({ editor, active }: { editor: Editor; active: boolean }) {
    const [open, setOpen] = useState(false)
    const [url, setUrl] = useState("")
    const apply = () => {
        const href = withProtocol(url.trim())
        const chain = editor.chain().focus().extendMarkRange("link")
        if (!url.trim()) chain.unsetLink().run()
        else if (editor.state.selection.empty && !active) chain.insertContent({ type: "text", text: url.trim(), marks: [{ type: "link", attrs: { href } }] }).run()
        else chain.setLink({ href }).run()
        setOpen(false)
    }
    return (
        <GlassPopover
            open={open}
            onOpenChange={(next) => {
                if (next) setUrl(String(editor.getAttributes("link").href ?? ""))
                setOpen(next)
            }}
        >
            <GlassPopoverTrigger asChild>
                <button type="button" className={TOOL} aria-label="Link" title="Link" aria-pressed={active}>
                    <Link2 aria-hidden />
                </button>
            </GlassPopoverTrigger>
            <GlassPopoverContent align="start" collisionPadding={8} className="pointer-events-auto max-w-[calc(100vw-1rem)] motion-reduce:animate-none">
                <div className="space-y-2">
                    <Input
                        value={url}
                        aria-label="Endereço do link"
                        placeholder="https://…"
                        onChange={(event) => setUrl(event.target.value)}
                        onKeyDown={(event) => {
                            if (event.key !== "Enter") return
                            event.preventDefault()
                            apply()
                        }}
                    />
                    <Button type="button" size="sm" onClick={apply} disabled={!url.trim() && !active}>
                        {!url.trim() && active ? "Remover link" : "Aplicar link"}
                    </Button>
                </div>
            </GlassPopoverContent>
        </GlassPopover>
    )
}

/** Envolve o trecho selecionado; onde não cabe (dentro de lista ou tabela), abre o bloco logo depois. */
export function addCallout(editor: Editor, kind: "leitura" | "segredo" | "revelar") {
    const attrs = { kind, blockId: kind === "revelar" ? newBlockId() : null }
    if (editor.chain().focus().wrapIn("journalCallout", attrs).run()) return
    const { $to } = editor.state.selection
    const at = $to.depth ? $to.after(1) : $to.pos
    editor
        .chain()
        .insertContentAt(at, { type: "journalCallout", attrs, content: [{ type: "paragraph" }] })
        .focus(at + 2)
        .run()
}

export function startMention(editor: Editor) {
    const { $from } = editor.state.selection
    const before = $from.parent.textBetween(Math.max(0, $from.parentOffset - 1), $from.parentOffset, undefined, " ")
    editor
        .chain()
        .focus()
        .insertContent(/\S/.test(before) ? " @" : "@")
        .run()
}

const STYLES = [
    { level: 0, label: "Texto" },
    { level: 1, label: "Título grande" },
    { level: 2, label: "Título" },
    { level: 3, label: "Subtítulo" },
] as const

/** Barra do editor. `entryBlocks`: imagens e blocos privados das entradas do diário; `"images"`, só as imagens. */
export function EditorToolbar({ editor, entryBlocks, onEmbed }: { editor: Editor; entryBlocks: boolean | "images"; onEmbed: (value: EmbedValue) => void }) {
    const state = useEditorState({
        editor,
        selector: ({ editor: current }) => ({
            bold: current.isActive("bold"),
            italic: current.isActive("italic"),
            strike: current.isActive("strike"),
            bullet: current.isActive("bulletList"),
            ordered: current.isActive("orderedList"),
            task: current.isActive("taskList"),
            quote: current.isActive("blockquote"),
            link: current.isActive("link"),
            table: current.isActive("table"),
            level: ([1, 2, 3] as const).find((level) => current.isActive("heading", { level })) ?? 0,
            undo: current.can().undo(),
            redo: current.can().redo(),
        }),
    })
    const run = () => editor.chain().focus()
    return (
        <div role="toolbar" aria-label="Formatação do texto" className="sticky top-0 z-20 flex flex-wrap items-center gap-0.5 rounded-t-lg border-b border-white/10 bg-background/90 p-1 backdrop-blur-md">
            <Tool label="Mencionar" icon={AtSign} onClick={() => startMention(editor)} />
            <ToolMenu editor={editor} label="Estilo do texto" trigger={<span className="text-xs">{STYLES.find((style) => style.level === state.level)?.label}</span>}>
                {STYLES.map(({ level, label }) => (
                    <GlassDropdownMenuItem key={level} onSelect={() => (level ? run().setHeading({ level }).run() : run().setParagraph().run())} className={cn(state.level === level && "text-primary")}>
                        {label}
                    </GlassDropdownMenuItem>
                ))}
            </ToolMenu>
            <Tool label="Negrito" icon={Bold} active={state.bold} onClick={() => run().toggleBold().run()} />
            <Tool label="Itálico" icon={Italic} active={state.italic} onClick={() => run().toggleItalic().run()} />
            <Tool label="Riscado" icon={Strikethrough} active={state.strike} onClick={() => run().toggleStrike().run()} />
            <LinkTool editor={editor} active={state.link} />
            <Tool label="Lista" icon={List} active={state.bullet} onClick={() => run().toggleBulletList().run()} />
            <Tool label="Lista numerada" icon={ListOrdered} active={state.ordered} onClick={() => run().toggleOrderedList().run()} />
            <Tool label="Lista de tarefas" icon={ListChecks} active={state.task} onClick={() => run().toggleTaskList().run()} />
            {entryBlocks && <Tool label="Imagens" icon={Images} onClick={() => onEmbed({ kind: "galeria", title: "", items: [] })} />}
            <ToolMenu
                editor={editor}
                label="Inserir bloco"
                trigger={
                    <>
                        <Plus aria-hidden /> <span className="text-xs">Bloco</span>
                    </>
                }
            >
                <GlassDropdownMenuItem onSelect={() => addCallout(editor, "leitura")}>
                    <BookAudio aria-hidden /> Leitura em voz alta
                </GlassDropdownMenuItem>
                {entryBlocks === true && (
                    <>
                        <GlassDropdownMenuItem onSelect={() => addCallout(editor, "segredo")}>
                            <Lock aria-hidden /> Só para o mestre
                        </GlassDropdownMenuItem>
                        <GlassDropdownMenuItem onSelect={() => addCallout(editor, "revelar")}>
                            <EyeOff aria-hidden /> Revelar depois
                        </GlassDropdownMenuItem>
                    </>
                )}
                <GlassDropdownMenuSeparator />
                <GlassDropdownMenuItem onSelect={() => onEmbed({ kind: "cartoes", title: "", items: [] })}>
                    <LayoutGrid aria-hidden /> Cartões
                </GlassDropdownMenuItem>
                <GlassDropdownMenuItem onSelect={() => onEmbed({ kind: "ficha", title: "", items: [] })}>
                    <FileUser aria-hidden /> Ficha
                </GlassDropdownMenuItem>
                <GlassDropdownMenuSeparator />
                <GlassDropdownMenuItem disabled={state.table} onSelect={() => run().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}>
                    <Table2 aria-hidden /> Tabela
                </GlassDropdownMenuItem>
                <GlassDropdownMenuItem onSelect={() => run().toggleBlockquote().run()}>
                    <Quote aria-hidden /> Citação
                </GlassDropdownMenuItem>
                <GlassDropdownMenuItem onSelect={() => run().setHorizontalRule().run()}>
                    <Minus aria-hidden /> Linha divisória
                </GlassDropdownMenuItem>
            </ToolMenu>
            <Tool label="Desfazer" icon={Undo2} disabled={!state.undo} onClick={() => run().undo().run()} />
            <Tool label="Refazer" icon={Redo2} disabled={!state.redo} onClick={() => run().redo().run()} />
        </div>
    )
}
