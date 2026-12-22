/**
 * Provisiona o acervo sonoro da mesa (DND-105) no storage privado do ambiente.
 *
 *   pnpm sound:import --source <pasta>            simulação: confere e mostra o que falta
 *   pnpm sound:import --source <pasta> --apply    envia o que falta e confere o que enviou
 *
 * `--source` é a pasta com os MP3 (procurados pelo nome, em qualquer nível) ou os ZIPs já extraídos.
 * O índice versionado em `src/features/campaigns/sound/library.json` diz quais são as faixas e o SHA-256
 * de cada uma. Usa as variáveis `S3_*` e nunca conecta ao Mongo.
 */
import { createHash } from "node:crypto"
import { existsSync } from "node:fs"
import { readdir, readFile } from "node:fs/promises"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { libraryKey, soundLibrary, type LibraryTrack } from "../src/features/campaigns/sound/schema"

export type LibraryStorage = {
    /** `null` só quando o objeto comprovadamente não existe; outra falha interrompe a importação. */
    read(key: string): Promise<Uint8Array | null>
    write(key: string, body: Buffer): Promise<void>
}
const sha256 = (body: Uint8Array) => createHash("sha256").update(body).digest("hex")

/** MP3 de cada faixa, com o conteúdo conferido contra o índice. Nada é enviado se faltar ou divergir algum. */
async function collect(source: string, tracks: LibraryTrack[]) {
    const names = await readdir(source, { recursive: true }),
        files = new Map<string, Buffer>(),
        problems: string[] = []
    for (const track of tracks) {
        const found = names.filter((name) => path.basename(name) === track.arquivo)
        for (const name of found) {
            const body = await readFile(path.join(source, name))
            if (sha256(body) === track.sha256) {
                files.set(track.id, body)
                break
            }
        }
        if (!files.has(track.id)) problems.push(`${track.arquivo}: ${found.length ? "SHA-256 diferente do índice" : "arquivo não encontrado"}`)
    }
    if (problems.length) throw new Error(`Acervo recusado:\n- ${problems.join("\n- ")}`)
    return files
}

export async function importLibrary({
    source,
    storage,
    apply,
    tracks = soundLibrary,
    log = console.log,
}: {
    source: string
    storage: LibraryStorage
    apply: boolean
    tracks?: LibraryTrack[]
    log?: (line: string) => void
}) {
    const files = await collect(source, tracks),
        result = { kept: 0, missing: 0, different: 0, sent: 0 }
    for (const track of tracks) {
        const key = libraryKey(track),
            stored = await storage.read(key)
        if (stored && sha256(stored) === track.sha256) {
            result.kept++
            continue
        }
        const reason = stored ? "different" : "missing"
        result[reason]++
        if (!apply) {
            log(`${stored ? "divergente" : "ausente"}: ${track.id}`)
            continue
        }
        await storage.write(key, files.get(track.id)!)
        const saved = await storage.read(key)
        if (!saved || sha256(saved) !== track.sha256) throw new Error(`O storage devolveu um conteúdo diferente do enviado: ${track.id}`)
        result.sent++
        log(`enviada: ${track.id}`)
    }
    return result
}

async function s3Storage(): Promise<{ storage: LibraryStorage; target: string }> {
    const { S3Client, GetObjectCommand, PutObjectCommand } = await import("@aws-sdk/client-s3")
    const { S3_ENDPOINT, S3_ACCESS_KEY, S3_SECRET_KEY, S3_REGION, S3_BUCKET } = process.env
    if (!S3_ENDPOINT || !S3_ACCESS_KEY || !S3_SECRET_KEY) throw new Error("Defina S3_ENDPOINT, S3_ACCESS_KEY e S3_SECRET_KEY.")
    const Bucket = S3_BUCKET || "default"
    const client = new S3Client({
        endpoint: S3_ENDPOINT,
        region: S3_REGION || "us-east-1",
        credentials: { accessKeyId: S3_ACCESS_KEY, secretAccessKey: S3_SECRET_KEY },
        forcePathStyle: true,
    })
    return {
        target: `${S3_ENDPOINT} · bucket ${Bucket}`,
        storage: {
            async read(Key) {
                try {
                    const { Body } = await client.send(new GetObjectCommand({ Bucket, Key }))
                    return (await Body?.transformToByteArray()) ?? null
                } catch (error) {
                    // 403 não prova ausência: a credencial pode não poder listar o bucket.
                    if ((error as { name?: string }).name === "NoSuchKey") return null
                    throw error
                }
            },
            async write(Key, Body) {
                await client.send(new PutObjectCommand({ Bucket, Key, Body, ContentType: "audio/mpeg" }))
            },
        },
    }
}

async function main(args: string[]) {
    const at = args.indexOf("--source"),
        source = at >= 0 ? args[at + 1] : undefined,
        apply = args.includes("--apply")
    if (!source) throw new Error("Informe --source <pasta com os MP3>.")
    if (existsSync(".env")) process.loadEnvFile(".env")
    const { storage, target } = await s3Storage()
    console.log(`Destino: ${target}\nConfira se é o mesmo da integração "Storage S3" deste ambiente.`)
    console.log(apply ? "Gravando o que falta." : "Simulação: nada será gravado. Use --apply para enviar.")
    const { kept, missing, different, sent } = await importLibrary({ source, storage, apply })
    console.log(`${soundLibrary.length} faixas · íntegras: ${kept} · ausentes: ${missing} · divergentes: ${different} · enviadas: ${sent}`)
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
    main(process.argv.slice(2)).catch((error: unknown) => {
        console.error(error instanceof Error ? error.message : error)
        process.exitCode = 1
    })
