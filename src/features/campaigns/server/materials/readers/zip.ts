import type { Readable } from "node:stream"
import yauzl, { type Entry, type ZipFile } from "yauzl"
import { MATERIAL_LIMITS } from "../../../materials/constants"
import { ReaderError } from "./types"

/**
 * Abre um ZIP sem extrair nada. Com `raw`, nome e tamanho de cada entrada ficam por conta de quem lê: um caminho proibido ou
 * um tamanho falso recusa só aquela entrada, não o arquivo inteiro.
 */
export function openZip(file: string, raw = false): Promise<ZipFile> {
    return new Promise((resolve, reject) =>
        yauzl.open(file, { lazyEntries: true, autoClose: false, decodeStrings: !raw, strictFileNames: true, validateEntrySizes: !raw }, (error, zip) => (error ? reject(new ReaderError("corrupted")) : resolve(zip))),
    )
}

/** Nome de uma entrada lida com `raw`; nulo quando o caminho é absoluto, sobe de nível ou usa barra invertida. */
export function entryPath(entry: Entry): string | null {
    try {
        const name = yauzl.getFileNameLowLevel(entry.generalPurposeBitFlag, entry.fileName as unknown as Buffer, entry.extraFields, true)
        return yauzl.validateFileName(name) ? null : name
    } catch {
        return null
    }
}
/** Atalho gravado por um sistema Unix. */
export const isLink = (entry: Entry) => entry.versionMadeBy >>> 8 === 3 && ((entry.externalFileAttributes >>> 16) & 0xf000) === 0xa000

/** Entradas na ordem do diretório central, com teto de quantidade. */
export async function* entriesOf(zip: ZipFile, max: number): AsyncGenerator<Entry> {
    if (zip.entryCount > max) throw new ReaderError("too-long")
    for (let i = 0; i < zip.entryCount; i++) {
        const entry = await new Promise<Entry | null>((resolve, reject) => {
            const clean = () => {
                zip.off("entry", onEntry)
                zip.off("end", onEnd)
                zip.off("error", onError)
            }
            const onEntry = (value: Entry) => (clean(), resolve(value))
            const onEnd = () => (clean(), resolve(null))
            const onError = () => (clean(), reject(new ReaderError("corrupted")))
            zip.on("entry", onEntry)
            zip.on("end", onEnd)
            zip.on("error", onError)
            zip.readEntry()
        })
        if (!entry) return
        yield entry
    }
}

export const streamOf = (zip: ZipFile, entry: Entry) =>
    new Promise<Readable>((resolve, reject) => zip.openReadStream(entry, (error, stream) => (error ? reject(new ReaderError("corrupted")) : resolve(stream))))

const OFFICE_BYTES = 300 * 1024 * 1024

/** DOCX e XLSX são ZIPs: infla contando os bytes de verdade antes de entregar o arquivo à biblioteca que o abre inteiro. */
export async function inspectOffice(file: string, folder: "word/" | "xl/") {
    const zip = await openZip(file)
    try {
        let total = 0
        let known = false
        for await (const entry of entriesOf(zip, 20000)) {
            if (entry.isEncrypted()) throw new ReaderError("password")
            if (entry.fileName.startsWith(folder)) known = true
            if (entry.fileName.endsWith("/")) continue
            const stream = await streamOf(zip, entry)
            try {
                for await (const chunk of stream) {
                    total += (chunk as Buffer).length
                    if (total > OFFICE_BYTES) throw new ReaderError("too-large")
                }
            } catch (error) {
                throw error instanceof ReaderError ? error : new ReaderError("corrupted")
            } finally {
                stream.destroy()
            }
            if (total > MATERIAL_LIMITS.fileBytes * 2) throw new ReaderError("too-large")
        }
        if (!known) throw new ReaderError("corrupted")
    } finally {
        zip.close()
    }
}
