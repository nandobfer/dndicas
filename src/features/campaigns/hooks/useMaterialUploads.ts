"use client"

import { useEffect, useRef, useSyncExternalStore } from "react"
import axios from "axios"
import { useQueryClient } from "@tanstack/react-query"
import { useAuth } from "@/core/hooks/useAuth"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import { formatAttachmentSize } from "@/lib/attachments"
import { randomId } from "@/lib/random-id"
import type { ApiResponse } from "@/lib/types/api"
import { MATERIAL_LIMITS } from "../materials/constants"
import { incompatibleHint } from "../materials/formats"
import type { UploadReservationDto, UploadResultDto } from "../materials/types"
import { campaignMaterialsKey, materialsPath } from "./useCampaignMaterials"
import { useUpdateHold } from "@/features/desktop/update-activity"

/**
 * Fila de envio dos materiais: reserva → PUT direto no storage → confirmação. Fica fora dos componentes, por pessoa e
 * campanha: trocar de área ou fechar a janela da mesa não interrompe os envios.
 */
export type UploadStatus = "queued" | "uploading" | "confirming" | "done" | "duplicate" | "error" | "refused"
export interface UploadItem {
    id: string
    batch: string
    name: string
    folder: string
    size: number
    status: UploadStatus
    progress: number
    /** Motivo da falha, ou o material que já tinha este conteúdo. */
    note: string | null
    replace?: string
}
interface Entry extends UploadItem {
    file: File
    /** Reserva cujo arquivo o storage já recebeu: tentar de novo só confirma. */
    sent?: string
}
export interface PickedFile {
    file: File
    folder: string
}

const PARALLEL = 3
const JUNK = /^(\.|Thumbs\.db$|desktop\.ini$|~\$)/i
export const isPending = ({ status }: Pick<UploadItem, "status">) => status === "queued" || status === "uploading" || status === "confirming"

class UploadQueue {
    private entries: readonly Entry[] = []
    private readonly listeners = new Set<() => void>()
    private readonly controllers = new Map<string, AbortController>()
    constructor(private readonly path: string) {}

    subscribe = (listener: () => void) => {
        this.listeners.add(listener)
        return () => void this.listeners.delete(listener)
    }
    snapshot = (): readonly UploadItem[] => this.entries

    private set(entries: readonly Entry[]) {
        this.entries = entries
        this.listeners.forEach((listener) => listener())
    }
    private patch(id: string, change: Partial<Entry>) {
        this.set(this.entries.map((entry) => (entry.id === id ? { ...entry, ...change } : entry)))
    }

    /** Um inválido aparece com o motivo e não segura os outros. */
    add = (picked: readonly PickedFile[], replace?: string) => {
        const batch = randomId()
        const files = picked.filter(({ file }) => !JUNK.test(file.name))
        const entries = files.map(({ file, folder }, i): Entry => {
            const refusal =
                i >= MATERIAL_LIMITS.batchFiles
                    ? `Envie até ${MATERIAL_LIMITS.batchFiles} arquivos por vez.`
                    : !file.size
                      ? "O arquivo está vazio."
                      : file.size > MATERIAL_LIMITS.fileBytes
                        ? `O arquivo passa de ${formatAttachmentSize(MATERIAL_LIMITS.fileBytes)}.`
                        : incompatibleHint(file.name)
            return { id: randomId(), batch, file, name: file.name, folder, size: file.size, status: refusal ? "refused" : "queued", progress: 0, note: refusal, ...(replace ? { replace } : {}) }
        })
        this.set([...this.entries, ...entries])
        this.next()
        return entries.length
    }
    retry = (id: string) => {
        this.patch(id, { status: "queued", note: null })
        this.next()
    }
    remove = (id: string) => {
        this.controllers.get(id)?.abort()
        this.set(this.entries.filter((entry) => entry.id !== id))
        this.next()
    }
    clear = () => this.set(this.entries.filter(isPending))

    private next() {
        const free = PARALLEL - this.entries.filter(({ status }) => status === "uploading" || status === "confirming").length
        for (const entry of this.entries.filter(({ status }) => status === "queued").slice(0, Math.max(0, free))) void this.send(entry)
    }

    private async send({ id, file, name, folder, size, batch, replace, sent }: Entry) {
        const controller = new AbortController()
        this.controllers.set(id, controller)
        const { signal } = controller
        this.patch(id, { status: sent ? "confirming" : "uploading", progress: sent ? 100 : 0 })
        let reservation = sent
        try {
            if (!reservation) {
                const reserved = unwrapApi((await api.post<ApiResponse<UploadReservationDto>>(`${this.path}/uploads`, { batch, name, folder, size, ...(replace ? { replace } : {}) }, { signal })).data)
                reservation = reserved.id
                await axios.put(reserved.url, file, { headers: reserved.headers, signal, onUploadProgress: ({ loaded }) => this.patch(id, { progress: Math.min(99, Math.round((loaded / size) * 100)) }) })
                this.patch(id, { sent: reservation, status: "confirming", progress: 100 })
            }
            const { status, material } = unwrapApi((await api.post<ApiResponse<UploadResultDto>>(`${this.path}/uploads/${reservation}/complete`, {}, { signal })).data)
            this.patch(id, { status: status === "duplicate" ? "duplicate" : "done", note: status === "duplicate" ? material.title : null })
        } catch (error) {
            // Sem conexão na confirmação, o arquivo já chegou; em qualquer outra falha o próximo envio reserva de novo.
            const answered = Boolean((error as { response?: unknown }).response)
            const keep = Boolean(this.entries.find((entry) => entry.id === id)?.sent) && !answered
            if (reservation && !keep) void Promise.resolve(api.delete(`${this.path}/uploads/${reservation}`)).catch(() => undefined)
            if (!signal.aborted) this.patch(id, { status: "error", note: apiErrorMessage(error, "Não foi possível enviar o arquivo."), ...(keep ? {} : { sent: undefined }) })
        } finally {
            this.controllers.delete(id)
            this.next()
        }
    }
}

const queues = new Map<string, UploadQueue>()
const NONE: readonly UploadItem[] = []

export function useMaterialUploads(campaignId: string) {
    const { userId } = useAuth()
    const client = useQueryClient()
    const key = `${userId}:${campaignId}`
    let queue = queues.get(key)
    if (!queue) queues.set(key, (queue = new UploadQueue(materialsPath(campaignId))))
    const items = useSyncExternalStore(queue.subscribe, queue.snapshot, () => NONE)
    const finished = items.filter(({ status }) => status === "done" || status === "duplicate").length
    const known = useRef(finished)
    useEffect(() => {
        if (finished > known.current) void client.invalidateQueries({ queryKey: campaignMaterialsKey(userId, campaignId) })
        known.current = finished
    }, [finished, client, userId, campaignId])
    const pending = items.some(isPending)
    useUpdateHold("uploads", pending)
    useEffect(() => {
        if (!pending) return
        const warn = (event: BeforeUnloadEvent) => event.preventDefault()
        window.addEventListener("beforeunload", warn)
        return () => window.removeEventListener("beforeunload", warn)
    }, [pending])
    return { items, pending, add: queue.add, retry: queue.retry, remove: queue.remove, clear: queue.clear }
}
export type MaterialUploads = ReturnType<typeof useMaterialUploads>

/** Seletor de arquivos ou de pasta: o caminho relativo vira a pasta do material. */
export const pickedFiles = (files: Iterable<File>): PickedFile[] => Array.from(files, (file) => ({ file, folder: file.webkitRelativePath.split("/").slice(0, -1).join("/") }))

/** Arquivos e pastas soltos na tela. As entradas são lidas antes do primeiro `await`: depois dele o navegador as esvazia. */
export async function droppedFiles(data: DataTransfer): Promise<PickedFile[]> {
    const entries = Array.from(data.items ?? [], (item) => (item.kind === "file" ? (item.webkitGetAsEntry?.() ?? null) : null)).filter((entry) => entry !== null)
    if (!entries.length) return pickedFiles(data.files)
    const found: PickedFile[] = []
    const walk = async (entry: FileSystemEntry, folder: string): Promise<void> => {
        if (found.length > MATERIAL_LIMITS.batchFiles) return
        if (entry.isFile) {
            const file = await new Promise<File | null>((resolve) => (entry as FileSystemFileEntry).file(resolve, () => resolve(null)))
            if (file) found.push({ file, folder })
            return
        }
        const reader = (entry as FileSystemDirectoryEntry).createReader()
        const inside = folder ? `${folder}/${entry.name}` : entry.name
        // O navegador devolve a pasta em blocos; só o bloco vazio é o fim.
        for (;;) {
            const batch = await new Promise<FileSystemEntry[]>((resolve) => reader.readEntries(resolve, () => resolve([])))
            if (!batch.length) return
            for (const child of batch) await walk(child, inside)
        }
    }
    for (const entry of entries) await walk(entry, "")
    return found
}
