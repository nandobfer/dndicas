import type { MaterialKind } from "./constants"

/** Formato real de um arquivo, decidido pelo conteúdo. A extensão só desempata o que tem a mesma assinatura. */
export type Detected = { ok: true; kind: MaterialKind; mime: string } | { ok: false; reason: "unsupported" | "password" | "empty"; hint: string }

const HINTS: Record<string, string> = {
    doc: "Arquivos .doc não são lidos. Salve como .docx e envie de novo.",
    xls: "Arquivos .xls não são lidos. Salve como .xlsx e envie de novo.",
    ppt: "Apresentações não são lidas. Exporte como PDF e envie de novo.",
    pptx: "Apresentações não são lidas. Exporte como PDF e envie de novo.",
    odt: "Arquivos .odt não são lidos. Salve como .docx e envie de novo.",
    ods: "Arquivos .ods não são lidos. Salve como .xlsx e envie de novo.",
    epub: "Arquivos .epub não são lidos. Converta para PDF e envie de novo.",
    rar: "Arquivos .rar não são abertos. Compacte como .zip e envie de novo.",
    "7z": "Arquivos .7z não são abertos. Compacte como .zip e envie de novo.",
    heic: "Fotos .heic não são lidas. Salve como JPEG e envie de novo.",
    heif: "Fotos .heif não são lidas. Salve como JPEG e envie de novo.",
    svg: "Imagens .svg não são aceitas. Exporte como PNG e envie de novo.",
    mp4: "Vídeos não são lidos. Extraia o áudio em MP3 ou M4A e envie de novo.",
    mov: "Vídeos não são lidos. Extraia o áudio em MP3 ou M4A e envie de novo.",
    mkv: "Vídeos não são lidos. Extraia o áudio em MP3 ou M4A e envie de novo.",
}
const GENERIC = "Este formato não é lido. Envie PDF, DOCX, TXT, Markdown, XLSX, CSV, imagem (PNG, JPEG, WebP), áudio ou ZIP."

export const extensionOf = (name: string) => /\.([a-z0-9]{1,8})$/i.exec(name)?.[1]?.toLowerCase() ?? ""
/** Orientação para uma extensão conhecida como incompatível; nula quando vale a pena enviar. */
export const incompatibleHint = (name: string): string | null => HINTS[extensionOf(name)] ?? null

const refuse = (hint: string, reason: "unsupported" | "password" | "empty" = "unsupported"): Detected => ({ ok: false, reason, hint })
const accept = (kind: MaterialKind, mime: string): Detected => ({ ok: true, kind, mime })
const ascii = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to))
const starts = (bytes: Uint8Array, ...values: number[]) => values.every((value, i) => bytes[i] === value)

const OFFICE = "application/vnd.openxmlformats-officedocument."

/** `head`: os primeiros bytes do arquivo (8 KB bastam). */
export function detectFormat(head: Uint8Array, name: string): Detected {
    if (!head.length) return refuse("O arquivo está vazio.", "empty")
    const ext = extensionOf(name)
    if (ascii(head, 0, Math.min(head.length, 1024)).includes("%PDF-")) return accept("pdf", "application/pdf")
    if (starts(head, 0x89, 0x50, 0x4e, 0x47)) return accept("image", "image/png")
    if (starts(head, 0xff, 0xd8, 0xff)) return accept("image", "image/jpeg")
    if (ascii(head, 0, 4) === "GIF8") return accept("image", "image/gif")
    if (ascii(head, 0, 4) === "RIFF") {
        const form = ascii(head, 8, 12)
        if (form === "WEBP") return accept("image", "image/webp")
        if (form === "WAVE") return accept("audio", "audio/wav")
        return refuse(GENERIC)
    }
    if (ascii(head, 0, 3) === "ID3" || (head[0] === 0xff && [0xfb, 0xf3, 0xf2, 0xfa].includes(head[1]!))) return accept("audio", "audio/mpeg")
    if (head[0] === 0xff && (head[1]! & 0xf6) === 0xf0) return accept("audio", "audio/aac")
    if (ascii(head, 0, 4) === "OggS") return accept("audio", "audio/ogg")
    if (ascii(head, 0, 4) === "fLaC") return accept("audio", "audio/flac")
    if (ascii(head, 4, 8) === "ftyp") {
        const brand = ascii(head, 8, 12)
        if (/^(M4A|M4B)/.test(brand) || ["m4a", "m4b"].includes(ext)) return accept("audio", "audio/mp4")
        if (/^(heic|heix|hevc|mif1|msf1|avif)/.test(brand)) return refuse(HINTS.heic!)
        return refuse(HINTS.mp4!)
    }
    if (starts(head, 0x1a, 0x45, 0xdf, 0xa3)) return ["weba", "webm"].includes(ext) ? accept("audio", "audio/webm") : refuse(HINTS.mkv!)
    if (starts(head, 0x50, 0x4b, 0x03, 0x04) || starts(head, 0x50, 0x4b, 0x05, 0x06)) {
        if (ext === "docx") return accept("docx", OFFICE + "wordprocessingml.document")
        if (ext === "xlsx") return accept("sheet", OFFICE + "spreadsheetml.sheet")
        if (HINTS[ext]) return refuse(HINTS[ext])
        return ext === "zip" ? accept("archive", "application/zip") : refuse(GENERIC)
    }
    // Documento antigo do Office ou um DOCX/XLSX com senha: os dois usam este contêiner.
    if (starts(head, 0xd0, 0xcf, 0x11, 0xe0)) return ext === "docx" || ext === "xlsx" ? refuse("O arquivo tem senha. Salve uma cópia sem senha e envie de novo.", "password") : refuse(HINTS[ext] ?? HINTS.doc!)
    if (ascii(head, 0, 4) === "Rar!") return refuse(HINTS.rar!)
    if (starts(head, 0x37, 0x7a, 0xbc, 0xaf)) return refuse(HINTS["7z"]!)
    return detectText(head, ext)
}

function detectText(head: Uint8Array, ext: string): Detected {
    if (HINTS[ext]) return refuse(HINTS[ext])
    const utf16 = starts(head, 0xff, 0xfe) || starts(head, 0xfe, 0xff)
    if (!utf16) for (const byte of head) if (byte === 0 || (byte < 9 && byte > 0) || byte === 0x0e || byte === 0x0f) return refuse(GENERIC)
    const text = ascii(head, 0, Math.min(head.length, 1024)).trimStart().toLowerCase()
    if (/^(<\?xml[^>]*>\s*)?(<!--.*?-->\s*)*<svg/.test(text)) return refuse(HINTS.svg!)
    if (["html", "htm"].includes(ext) || /^<!doctype html|^<html/.test(text)) return accept("web", "text/html")
    if (ext === "csv" || ext === "tsv") return accept("sheet", "text/csv")
    // Lista de reprodução e afins: texto puro, mas nada que valha como material.
    if (["", "txt", "md", "markdown", "text", "log", "rtf"].includes(ext) && !text.startsWith("{\\rtf")) return accept("text", "text/plain")
    return refuse(ext === "rtf" || text.startsWith("{\\rtf") ? "Arquivos .rtf não são lidos. Salve como .docx e envie de novo." : GENERIC)
}

export function decodeText(bytes: Uint8Array): string {
    const encoding = starts(bytes, 0xff, 0xfe) ? "utf-16le" : starts(bytes, 0xfe, 0xff) ? "utf-16be" : "utf-8"
    try {
        return new TextDecoder(encoding, { fatal: true }).decode(bytes)
    } catch {
        return new TextDecoder("windows-1252").decode(bytes)
    }
}

/** Para o seletor de arquivos do navegador. */
export const ACCEPTED_FILES = ".pdf,.docx,.txt,.md,.markdown,.csv,.xlsx,.png,.jpg,.jpeg,.webp,.gif,.mp3,.m4a,.wav,.ogg,.opus,.flac,.aac,.weba,.html,.htm,.zip"
