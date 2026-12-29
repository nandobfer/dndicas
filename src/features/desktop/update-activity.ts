import { useEffect } from "react"
import { isCampaignTable } from "@/features/campaign-shared/layout"
import { BASE_PATH } from "@/lib/base-path"
import type { UpdateHold } from "./update-contract"

/**
 * Registro do que não pode ser interrompido por uma atualização. Cada origem segura a própria entrada: o fim de uma não
 * libera a outra. Fora do aplicativo o registro existe, mas ninguém o lê.
 */
const active = new Map<symbol, UpdateHold>()
const listeners = new Set<() => void>()
const notify = () => listeners.forEach((listener) => listener())

export function holdUpdates(hold: UpdateHold): () => void {
    const key = Symbol(hold)
    active.set(key, hold)
    notify()
    return () => {
        if (active.delete(key)) notify()
    }
}

export function onUpdateHolds(listener: () => void) {
    listeners.add(listener)
    return () => void listeners.delete(listener)
}

/** Segura as atualizações enquanto `on` for verdadeiro. */
export function useUpdateHold(hold: UpdateHold, on: boolean) {
    useEffect(() => (on ? holdUpdates(hold) : undefined), [hold, on])
}

const TEXT = 'textarea, [contenteditable="true"], [contenteditable=""]'
const edited = new Set<Element>()

/** Rede de proteção para janelas sem registro próprio: texto digitado nelas segura a atualização até fecharem. */
export function watchEditedDialogs() {
    const typed = (event: Event) => {
        const dialog = event.target instanceof Element ? event.target.closest('[role="dialog"], [role="alertdialog"]') : null
        if (dialog) edited.add(dialog)
    }
    document.addEventListener("input", typed, true)
    return () => {
        document.removeEventListener("input", typed, true)
        edited.clear()
    }
}

function typing() {
    for (const dialog of edited) if (!dialog.isConnected) edited.delete(dialog)
    if (edited.size) return true
    const field = document.activeElement?.closest<HTMLElement>(TEXT)
    return Boolean(field && (field instanceof HTMLTextAreaElement ? field.value : field.textContent)?.trim())
}

/**
 * Para a página enquanto o aplicativo prepara o instalador: nada novo pode começar depois da última resposta. Parar tira o
 * foco do campo, então o texto em digitação é registrado antes. Devolve como soltar.
 */
export function freezePage(): () => void {
    const release = typing() ? holdUpdates("editing") : undefined
    const field = document.activeElement
    document.documentElement.toggleAttribute("inert", true)
    if (field instanceof HTMLElement) field.blur()
    return () => {
        document.documentElement.toggleAttribute("inert", false)
        if (field instanceof HTMLElement) field.focus()
        release?.()
    }
}

/** O bloqueio está mesmo aplicado: é o que o aplicativo exige antes de instalar. */
export const isPageFrozen = () => document.documentElement.hasAttribute("inert")

/** Lido na hora: a mesa vem do endereço atual, não do que alguém lembrou de registrar. */
export function currentHolds(): UpdateHold[] {
    const { pathname, search } = window.location
    const holds = new Set(active.values())
    if (isCampaignTable(pathname.slice(BASE_PATH.length), new URLSearchParams(search).get("mesa"))) holds.add("table")
    if (typing()) holds.add("editing")
    return [...holds].sort()
}
