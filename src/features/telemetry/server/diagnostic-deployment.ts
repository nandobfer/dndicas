import { createHash } from "node:crypto"

type Env = Record<string, string | undefined>
/** `publication`: referência opaca desta implantação, a única que chega à página. */
export type Release = { commit: string; publication: string }

export const opaque = (value: string) => createHash("sha256").update(value).digest("hex").slice(0, 16)

/**
 * Versão no ar, pelo que o deploy gravou no ambiente do processo (`scripts/deploy-production.sh`). `APP_VERSION` não serve: dois deploys podem
 * ter a mesma. A execução do deploy entra na referência para uma página aberta antes de republicar o mesmo commit não somar na seguinte.
 */
export function releaseOf({ DNDICAS_RELEASE_COMMIT: commit, DNDICAS_RELEASE_DEPLOYMENT: run }: Env): Release | null {
    if (!commit || !/^[a-f0-9]{40}$/.test(commit) || !run || !/^\d{1,20}-\d{1,6}$/.test(run)) return null
    return { commit, publication: opaque(`${commit}|${run}`) }
}
