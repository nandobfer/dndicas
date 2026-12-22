import { parentPort, workerData } from "node:worker_threads"
import { createSession } from "./session"
import { ReaderError, type ReaderTask, type WorkerMessage } from "./types"

/** Entrada do worker dos leitores: só age quando é iniciado por `reader-pool.ts`. */
if (parentPort && (workerData as { materials?: boolean } | null)?.materials) {
    const port = parentPort
    const session = createSession()
    const send = (message: WorkerMessage, transfer: ArrayBuffer[] = []) => port.postMessage(message, transfer)
    port.on("message", ({ seq, task }: { seq: number; task: ReaderTask }) => {
        void session.run(task).then(
            (result) => send({ type: "done", seq, result }, result instanceof Uint8Array ? [result.buffer as ArrayBuffer] : []),
            (error: unknown) => send({ type: "failed", seq, code: error instanceof ReaderError ? error.code : "reader" }),
        )
    })
    send({ type: "ready" })
}
