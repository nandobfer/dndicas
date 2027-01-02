/**
 * Instrumentation do Next.js — executa uma vez quando o servidor inicia.
 *
 * O app roda num único processo Node persistente (PM2 com uma instância ou um processo no Docker):
 * 1. conecta no MongoDB e roda as migrações idempotentes (inclusive a cópia única do `.env` legado
 *    para as integrações, `seed-integrations-from-env`) — sem banco, o app sobe e tenta de novo no
 *    primeiro acesso;
 * 2. inicia o agendador interno das rotinas (Integrações › Crons) com tick a cada minuto. A rota
 *    `/api/routines/scheduler-tick` executa o MESMO motor sob demanda;
 * 3. retoma as preparações de combate do Maddox que o reinício deixou sem job (DND-75), as leituras de
 *    materiais (DND-127) e as estruturações de campanha (DND-128).
 */
export async function register() {
    // O bloco positivo é necessário: o Webpack também compila este arquivo para o edge e só descarta os `import()`
    // que estão dentro dele. Com `return` antecipado, o build falha ao resolver módulos do Node.
    if (process.env.NEXT_RUNTIME === "nodejs") {
        if (process.env.NODE_ENV === "production") {
            const { startPrometheus } = await import("@/lib/observability/prometheus")
            startPrometheus()
        }
        const {invalidateRooms}=await import('@/features/hocuspocus/server/lifecycle')
        process.once('exit',()=>invalidateRooms())

        const [{ dbConnect }, { logger }] = await Promise.all([import("@/lib/db"), import("@/lib/logger")])
        let connected = false
        try {
            await dbConnect()
            connected = true
            void import('@/features/livekit/server/recovery').then(m=>m.recover()).catch(()=>logger.warn('Recuperação LiveKit pendente.'))
        } catch (error) {
            logger.error({ err: error }, "[boot] Falha ao conectar no banco ou rodar as migrações; nova tentativa no primeiro acesso")
        }

        // Central de integrações (`@nandobfer/integracoes`, DND-79) e o agendador dela.
        const { startCronScheduler } = await import("@/lib/integrations/scheduler")
        startCronScheduler()

        // DND-108: liga a coleta conforme Integrações › Telemetria e acompanha as mudanças.
        void import("@/features/telemetry/server/settings")
            .then(({ startTelemetry }) => startTelemetry())
            .catch((error: unknown) => logger.error({ reason: (error as Error)?.name }, "[boot] Falha ao iniciar a coleta da telemetria"))

        // DND-207 e DND-208: agregados do motor da mesa para o Opex, no ambiente de teste do épico ou em produção, se houver destino.
        void import("@/features/telemetry/server/epic-diagnostics")
            .then(({ startEpicDiagnostics }) => startEpicDiagnostics())
            .catch((error: unknown) => logger.error({ reason: (error as Error)?.name }, "[boot] Falha ao iniciar o envio dos agregados do motor"))

        if (connected) {
            await (await import("@/features/maddox/models/maddox-plan")).planIndexes()
            void import("@/features/maddox/server/plan/service").then(m => m.recoverPlans()).catch(() => logger.error("[boot] Falha ao retomar aventuras do Maddox"))
        }

        // DND-75: preparações de combate do Maddox que o reinício deixou sem job (a fila vive só na memória) voltam à fila.
        void import("@/features/maddox/server/combat-prep-recovery")
            .then(({ recoverCombatPreps }) => recoverCombatPreps())
            .catch((error: unknown) => logger.error({ err: error }, "[boot] Falha ao retomar as preparações de combate do Maddox"))

        // DND-28: tarefas do mestre pelo terminal que o reinício deixou sem job expiram (a retomada do turno as recria).
        void import("@/features/maddox/server/harness-recovery")
            .then(({ recoverHarnessTasks }) => recoverHarnessTasks())
            .catch((error: unknown) => logger.error({ err: error }, "[boot] Falha ao recuperar as tarefas do mestre pelo terminal"))

        // DND-127: leituras de materiais das campanhas que o reinício interrompeu (a fila e a posse ficam no banco).
        void import("@/features/campaigns/server/materials/recovery")
            .then(({ recoverMaterials }) => recoverMaterials())
            .catch((error: unknown) => logger.error({ reason: (error as Error)?.name }, "[boot] Falha ao retomar a leitura dos materiais"))

        // DND-128: estruturações interrompidas no meio de uma rodada ou de uma aprovação.
        void import("@/features/campaigns/server/structure/recovery")
            .then(({ recoverStructures }) => recoverStructures())
            .catch((error: unknown) => logger.error({ reason: (error as Error)?.name }, "[boot] Falha ao retomar a estruturação das campanhas"))

        // DND-145: reconstruções do histórico que o reinício interrompeu.
        void import("@/features/campaigns/server/history/recovery")
            .then(({ recoverHistories }) => recoverHistories())
            .catch((error: unknown) => logger.error({ reason: (error as Error)?.name }, "[boot] Falha ao retomar a reconstrução do histórico"))

        // DND-129: capítulos cuja preparação o reinício interrompeu.
        void import("@/features/campaigns/server/chapters/recovery")
            .then(({ recoverChapters }) => recoverChapters())
            .catch((error: unknown) => logger.error({ reason: (error as Error)?.name }, "[boot] Falha ao retomar a preparação dos capítulos"))

        // DND-130: sessões cuja preparação o reinício interrompeu.
        void import("@/features/campaigns/server/session-prep/recovery")
            .then(({ recoverPreps }) => recoverPreps())
            .catch((error: unknown) => logger.error({ reason: (error as Error)?.name }, "[boot] Falha ao retomar a preparação das sessões"))

        // DND-135: fichas e retratos do elenco que o reinício interrompeu.
        void import("@/features/campaigns/server/cast/recovery")
            .then(({ recoverCast }) => recoverCast())
            .catch((error: unknown) => logger.error({ reason: (error as Error)?.name }, "[boot] Falha ao retomar o preparo do elenco"))

        // DND-170: personagens preparados que o reinício interrompeu.
        void import("@/features/campaigns/server/pregen-drafts/recovery")
            .then(({ recoverPregenDrafts }) => recoverPregenDrafts())
            .catch((error: unknown) => logger.error({ reason: (error as Error)?.name }, "[boot] Falha ao retomar a criação de personagens preparados"))

        // DND-157: distribuições do elenco nas cenas que o reinício interrompeu.
        void import("@/features/campaigns/server/cast/distribution/recovery")
            .then(({ recoverDistributions }) => recoverDistributions())
            .catch((error: unknown) => logger.error({ reason: (error as Error)?.name }, "[boot] Falha ao retomar a distribuição do elenco"))

        // DND-136: lugares das cenas cuja preparação o reinício interrompeu.
        void import("@/features/campaigns/server/scene-prep/recovery")
            .then(({ recoverPlaces }) => recoverPlaces())
            .catch((error: unknown) => logger.error({ reason: (error as Error)?.name }, "[boot] Falha ao retomar a preparação dos lugares"))

        // DND-158: plantas, artes e conferências do Battlemaps que o reinício interrompeu.
        void import("@/features/campaigns/server/battlemaps/recovery")
            .then(({ recoverBattlemaps }) => recoverBattlemaps())
            .catch((error: unknown) => logger.error({ reason: (error as Error)?.name }, "[boot] Falha ao retomar os battlemaps interrompidos"))

        // DND-138: "Preparar tudo para jogar" que o reinício interrompeu.
        void import("@/features/campaigns/server/ready/recovery")
            .then(({ recoverReady }) => recoverReady())
            .catch((error: unknown) => logger.error({ reason: (error as Error)?.name }, "[boot] Falha ao retomar a preparação da sessão para jogar"))

        // DND-174: "Preparar one-shot" que o reinício interrompeu.
        void import("@/features/campaigns/server/oneshot/recovery")
            .then(({ recoverOneShots }) => recoverOneShots())
            .catch((error: unknown) => logger.error({ reason: (error as Error)?.name }, "[boot] Falha ao retomar a preparação da one-shot"))

        // DND-133: análises de divergências que o reinício interrompeu.
        void import("@/features/campaigns/server/divergence/recovery")
            .then(({ recoverDivergences }) => recoverDivergences())
            .catch((error: unknown) => logger.error({ reason: (error as Error)?.name }, "[boot] Falha ao retomar a análise de divergências"))

        // DND-141: leituras do tempo e dos relógios que o reinício interrompeu.
        void import("@/features/campaigns/server/arcs/recovery")
            .then(({ recoverArcs }) => recoverArcs())
            .catch((error: unknown) => logger.error({ reason: (error as Error)?.name }, "[boot] Falha ao retomar a leitura do tempo e dos relógios"))

        // DND-143: leituras de coerência que o reinício interrompeu.
        void import("@/features/campaigns/server/coherence/recovery")
            .then(({ recoverCoherence }) => recoverCoherence())
            .catch((error: unknown) => logger.error({ reason: (error as Error)?.name }, "[boot] Falha ao retomar a leitura de coerência"))

        // DND-173: sugestões do final da história que o reinício interrompeu.
        void import("@/features/campaigns/server/conclusion/recovery")
            .then(({ recoverConclusions }) => recoverConclusions())
            .catch((error: unknown) => logger.error({ reason: (error as Error)?.name }, "[boot] Falha ao retomar as sugestões do final da história"))

        // DND-134: rodadas de ajustes da preparação que o reinício interrompeu.
        void import("@/features/campaigns/server/reconcile/recovery")
            .then(({ recoverReconcile }) => recoverReconcile())
            .catch((error: unknown) => logger.error({ reason: (error as Error)?.name }, "[boot] Falha ao retomar os ajustes da preparação"))

        // DND-146: cópias de preparação que o reinício interrompeu.
        void import("@/features/campaigns/server/adventures/recovery")
            .then(({ recoverCopies }) => recoverCopies())
            .catch((error: unknown) => logger.error({ reason: (error as Error)?.name }, "[boot] Falha ao retomar as cópias de preparação"))

        // DND-155: atlas cuja montagem o reinício interrompeu.
        void import("@/features/campaigns/server/atlas/assembly/recovery")
            .then(({ recoverAssemblies }) => recoverAssemblies())
            .catch((error: unknown) => logger.error({ reason: (error as Error)?.name }, "[boot] Falha ao retomar a montagem do atlas"))
    }
}
