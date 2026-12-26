import { createHash } from "node:crypto"
import { headFile, storageErrorInfo } from "@/lib/storage/s3"
import type { CopyFilesDto, MissingFileDto } from "../../adventures/types"
import type { CopyPieceDoc, MissingFile } from "../../models/adventures"

/**
 * Arquivos da origem que não existem mais (DND-179). Só uma resposta clara de "não existe" conta como ausente: recusa ou silêncio do
 * armazenamento quer dizer que não se sabe.
 */

const TOGETHER = 8
/** O mestre volta a este passo várias vezes: o que acabou de ser visto não é conferido de novo. */
const SEEN_MS = 5 * 60_000
const SEEN_MAX = 20_000
const seen = new Map<string, number>()

export const isAbsent = (error: unknown) => storageErrorInfo(error).kind === "not_found"

async function look(key: string): Promise<"here" | "absent" | "unknown"> {
    if ((seen.get(key) ?? 0) > Date.now()) return "here"
    try {
        await headFile(key)
    } catch (error) {
        return isAbsent(error) ? "absent" : "unknown"
    }
    if (seen.size >= SEEN_MAX) seen.clear()
    seen.set(key, Date.now() + SEEN_MS)
    return "here"
}

/** Os que faltam na lista. Sem resposta do armazenamento, para de insistir e avisa. */
export async function findMissing(files: readonly MissingFile[]): Promise<{ missing: MissingFile[]; unknown: boolean }> {
    const queue = [...new Map(files.map((file) => [file.key, file])).values()]
    const missing: MissingFile[] = []
    let unknown = false
    await Promise.all(
        Array.from({ length: Math.min(TOGETHER, queue.length) }, async () => {
            for (let file = queue.shift(); file && !unknown; file = queue.shift()) {
                const state = await look(file.key)
                if (state === "absent") missing.push(file)
                else if (state === "unknown") unknown = true
            }
        }),
    )
    return { missing, unknown }
}

/** Uma cópia separada antes da DND-179 não diz o que cada arquivo era. */
export const missingOf = ({ from, kind = "image", title = "" }: Pick<Extract<CopyPieceDoc, { type: "file" }>, "from" | "kind" | "title">): MissingFile => ({ key: from, kind, title })
/** O aceite do mestre vale para cada arquivo que ele viu. A chave do armazenamento não sai do servidor. */
const fileId = (key: string) => createHash("sha256").update(key).digest("base64url").slice(0, 22)
/** Separa os arquivos que o mestre aceitou deixar dos que ele ainda não viu faltar. */
export function byAcceptance(files: readonly MissingFile[], accepted: readonly string[] = []) {
    const ids = new Set(accepted)
    return { known: files.filter((file) => ids.has(fileId(file.key))), fresh: files.filter((file) => !ids.has(fileId(file.key))) }
}
export const presentMissing = (files: readonly MissingFile[] | undefined): MissingFileDto[] => (files ?? []).map(({ key, kind, title }) => ({ id: fileId(key), kind, title })).sort((a, b) => a.kind.localeCompare(b.kind) || a.title.localeCompare(b.title, "pt-BR"))
export const filesDto = ({ missing, unknown }: { missing: MissingFile[]; unknown: boolean }): CopyFilesDto => ({ missing: presentMissing(missing), unknown })
