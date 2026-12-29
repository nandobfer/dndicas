//! Espaço em disco, com o livre simulado: nada aqui enche o disco de verdade.

mod cache_support;

use std::{
    fs,
    path::Path,
    sync::{
        atomic::{AtomicU64, Ordering},
        mpsc::{channel, Receiver},
        Mutex,
    },
    thread,
    time::Duration,
};

use cache_support::*;
use dndicas_desktop::{
    cache::{
        budget::{limit, CEILING, MAX_ENTRIES, MAX_IDLE_MS, RESERVE, SHARE},
        store::{MapCache, Ports, Step},
    },
    contracts::Refusal,
};

#[test]
fn o_limite_acompanha_o_espaco_e_preserva_a_reserva() {
    assert_eq!(limit(1000 * GIB, 0), CEILING);
    assert_eq!(limit(20 * GIB, 0), 20 * GIB / SHARE);
    assert_eq!(limit(19 * GIB, GIB), limit(20 * GIB, 0), "o que o cache ocupa não reduz o próprio limite");
    assert_eq!(limit(RESERVE, 0), 0);
    assert_eq!(limit(RESERVE + 10, 0), 10);
    assert_eq!(limit(0, 0), 0);
}

#[test]
fn sem_espaco_seguro_ou_sem_saber_dele_nada_novo_e_guardado() {
    let lab = Lab::new();
    let cache = lab.open();
    save(&cache, "a:image", "\"1\"", MAP).unwrap();
    for free in [RESERVE / 2, UNKNOWN] {
        lab.free.store(free, Ordering::SeqCst);
        assert_eq!(save(&cache, "b:image", "\"2\"", MAP), Err(Refusal::Failed));
    }
    let status = cache.status();
    assert_eq!((status.limit, status.faults.space, status.files), (None, 2, 1));
    assert_eq!(cache.read(&at("a:image"), "\"1\"", KEY).unwrap(), MAP, "o que já estava guardado continua valendo");
}

#[test]
fn sai_primeiro_o_parado_ha_mais_tempo() {
    let lab = Lab::new();
    let cache = lab.open();
    for slot in ["a", "b", "c"] {
        save(&cache, slot, "\"1\"", MAP).unwrap();
    }
    cache.read(&at("a"), "\"1\"", KEY).unwrap();
    // Só cabe o que já está ocupado: o quarto tira o "b", porque o "a" acabou de ser usado.
    lab.free.store(RESERVE, Ordering::SeqCst);
    save(&cache, "d", "\"1\"", MAP).unwrap();
    let kept = |slot: &str| cache.find(&at(slot)).unwrap().entry.is_some();
    assert_eq!([kept("a"), kept("b"), kept("c"), kept("d")], [true, false, true, true]);
    assert_eq!(cache.status().discards.space, 1);
}

#[test]
fn a_manutencao_encolhe_com_o_disco_e_tira_os_vencidos() {
    let lab = Lab::new();
    let cache = lab.open();
    save(&cache, "a", "\"1\"", MAP).unwrap();
    lab.now.fetch_add(MAX_IDLE_MS, Ordering::SeqCst);
    save(&cache, "b", "\"1\"", MAP).unwrap();
    lab.now.fetch_add(10, Ordering::SeqCst);
    cache.maintain();
    assert_eq!((cache.status().files, cache.status().discards.expired), (1, 1));
    lab.free.store(0, Ordering::SeqCst);
    cache.maintain();
    assert_eq!((cache.status().files, lab.files().len()), (0, 0));
}

#[test]
fn ha_teto_de_quantidade() {
    let lab = Lab::new();
    let cache = lab.open();
    for index in 0..MAX_ENTRIES + 1 {
        save(&cache, &format!("cena-{index}"), "\"1\"", b"x").unwrap();
    }
    assert_eq!(cache.status().files as usize, MAX_ENTRIES);
    assert_eq!(cache.find(&at("cena-0")).unwrap().entry, None);
}

#[test]
fn duas_gravacoes_ao_mesmo_tempo_nao_dividem_o_mesmo_espaco() {
    let lab = Lab::new();
    let cache = lab.open();
    save(&cache, "a", "\"1\"", MAP).unwrap();
    let size = cache.status().bytes;
    cache.clear();
    // Cabe uma e meia.
    lab.free.store(RESERVE + size + size / 2, Ordering::SeqCst);
    let generation = cache.find(&at("a")).unwrap().generation;
    let stage = |slot: &str| cache.stage(header(slot, "\"1\"", generation), MAP.to_vec());

    let first = stage("a").unwrap().unwrap();
    lab.free.store(RESERVE + size / 2, Ordering::SeqCst);
    assert_eq!(stage("b").err(), Some(Refusal::Failed));
    assert_eq!((cache.status().faults.space, lab.files().len()), (1, 1));
    // Reservado e ainda sem nada escrito: o disco parece livre, mas o lugar já tem dono.
    std::fs::remove_file(lab.files().remove(0)).unwrap();
    lab.free.store(RESERVE + size + size / 2, Ordering::SeqCst);
    assert_eq!(stage("b").err(), Some(Refusal::Failed));
    // Desistir devolve o lugar.
    drop(first);
    let second = stage("b").unwrap().unwrap();
    cache.commit(second).unwrap();
    assert_eq!((cache.status().files, cache.status().bytes), (1, size));
    // Guardada, ela ocupa o lugar uma vez só: a próxima a tira para caber.
    lab.free.store(RESERVE + size / 2, Ordering::SeqCst);
    cache.commit(stage("c").unwrap().unwrap()).unwrap();
    assert_eq!((cache.status().files, cache.status().discards.space), (1, 1));
}

#[test]
fn gravacao_recusada_ou_com_falha_devolve_o_lugar() {
    let lab = Lab::new();
    let cache = lab.open();
    save(&cache, "a", "\"1\"", MAP).unwrap();
    let size = cache.status().bytes;
    cache.clear();
    lab.free.store(RESERVE + size, Ordering::SeqCst);

    std::fs::remove_dir_all(&lab.folder).unwrap();
    assert_eq!(save(&cache, "a", "\"1\"", MAP), Err(Refusal::Failed));
    assert_eq!(cache.status().faults.write, 1);
    std::fs::create_dir_all(&lab.folder).unwrap();

    let generation = cache.find(&at("a")).unwrap().generation;
    let late = cache.stage(header("a", "\"1\"", generation), MAP.to_vec()).unwrap().unwrap();
    cache.clear();
    assert_eq!(cache.commit(late), Err(Refusal::Stale));
    save(&cache, "a", "\"1\"", MAP).unwrap();
}

#[test]
fn as_gravacoes_em_curso_contam_no_teto_de_quantidade() {
    let lab = Lab::new();
    let cache = lab.open();
    for index in 0..MAX_ENTRIES {
        save(&cache, &format!("cena-{index}"), "\"1\"", b"x").unwrap();
    }
    let generation = cache.find(&at("nova-a")).unwrap().generation;
    let staged = ["nova-a", "nova-b"].map(|slot| cache.stage(header(slot, "\"1\"", generation), b"x".to_vec()).unwrap().unwrap());
    for staged in staged {
        cache.commit(staged).unwrap();
    }
    assert_eq!(cache.status().files as usize, MAX_ENTRIES);
}

#[test]
fn o_provisorio_que_ja_ocupa_o_disco_nao_conta_em_dobro() {
    let lab = Lab::new();
    let cache = lab.open();
    save(&cache, "a", "\"1\"", MAP).unwrap();
    let size = cache.status().bytes;
    cache.clear();
    // Cabem dois e quase meio.
    let room = RESERVE + size * 12 / 5;
    lab.free.store(room, Ordering::SeqCst);
    let limit = cache.status().limit;
    let generation = cache.find(&at("a")).unwrap().generation;
    let stage = |slot: &str| cache.stage(header(slot, "\"1\"", generation), MAP.to_vec());

    let first = stage("a").unwrap().unwrap();
    lab.free.store(room - size, Ordering::SeqCst);
    assert_eq!(cache.status().limit, limit, "gravar o provisório não encolhe o limite");
    let second = stage("b").unwrap().unwrap();
    lab.free.store(room - size * 2, Ordering::SeqCst);
    // O terceiro não cabe: a reserva dos outros dois continua inteira.
    assert_eq!(stage("c").err(), Some(Refusal::Failed));
    cache.commit(first).unwrap();
    cache.commit(second).unwrap();
    cache.maintain();
    let status = cache.status();
    assert_eq!((status.files, status.bytes, status.limit, status.discards.space), (2, size * 2, limit, 0));
}

#[test]
fn o_provisorio_pela_metade_devolve_so_o_que_ja_escreveu() {
    let lab = Lab::new();
    let cache = lab.open();
    save(&cache, "a", "\"1\"", MAP).unwrap();
    let size = cache.status().bytes;
    cache.clear();
    let room = RESERVE + size * 2;
    lab.free.store(room, Ordering::SeqCst);
    let generation = cache.find(&at("a")).unwrap().generation;
    let stage = |slot: &str| cache.stage(header(slot, "\"1\"", generation), MAP.to_vec());

    let _first = stage("a").unwrap().unwrap();
    std::fs::OpenOptions::new().write(true).open(lab.files().remove(0)).unwrap().set_len(size / 2).unwrap();
    lab.free.store(room - size / 2 - 1, Ordering::SeqCst);
    assert_eq!(stage("b").err(), Some(Refusal::Failed), "falta um byte");
    lab.free.store(room - size / 2, Ordering::SeqCst);
    assert!(stage("b").unwrap().is_some());
}

/// Só para não travar: vencido, o teste falha.
fn arrives<T>(events: &Mutex<Receiver<T>>, event: &str) -> T {
    events.lock().unwrap().recv_timeout(Duration::from_secs(15)).unwrap_or_else(|_| panic!("não aconteceu: {event}"))
}

#[test]
fn a_gravacao_que_avanca_durante_a_medicao_nao_conta_em_dobro() {
    /// O que os arquivos da pasta ocupam, de verdade.
    fn used(folder: &Path) -> u64 {
        fs::read_dir(folder)
            .unwrap()
            .flatten()
            .filter(|file| file.file_name() != "indice.json")
            .filter_map(|file| file.metadata().ok())
            .map(|file| file.len())
            .sum()
    }
    /// `MAP` cifrado.
    const SIZE: u64 = MAP.len() as u64 + 36;
    let lab = Lab::new();
    // Cabem dois e meio, cada um escrito de uma vez só.
    let room = RESERVE + SIZE * 5 / 2;
    let (first_ready, ready) = channel();
    let (second_measured, measured) = channel();
    let (first_moved, moved) = channel();
    let (ready, measured, moved) = (Mutex::new(ready), Mutex::new(measured), Mutex::new(moved));

    let folder = lab.folder.clone();
    let queries = AtomicU64::new(0);
    let free = move |_: &Path| {
        // A segunda consulta é a da segunda gravação, que já mediu os provisórios: só agora a primeira pode escrever.
        if queries.fetch_add(1, Ordering::SeqCst) == 1 {
            second_measured.send(()).unwrap();
            let step = arrives(&moved, "a primeira gravação escrever ou esperar a vez");
            assert_eq!(step, Step::Blocked, "a primeira gravação avançou no meio da medição");
        }
        Some(room - used(&folder))
    };
    let steps = AtomicU64::new(0);
    let step = move |step: Step| match steps.fetch_add(1, Ordering::SeqCst) {
        0 => {
            assert_eq!(step, Step::Ready);
            first_ready.send(()).unwrap();
            arrives(&measured, "a segunda gravação medir os provisórios");
        }
        1 => first_moved.send(step).unwrap(),
        _ => {}
    };
    let ports = Ports { now: Box::new(|| 1), free: Box::new(free), step: Box::new(step) };
    let cache = MapCache::open(lab.folder.clone(), ports).unwrap();
    let generation = cache.find(&at("a")).unwrap().generation;
    let stage = |slot: &str| cache.stage(header(slot, "\"1\"", generation), MAP.to_vec());
    thread::scope(|scope| {
        let first = scope.spawn(|| stage("a"));
        arrives(&ready, "a primeira gravação chegar à escrita");
        let second = stage("b").expect("a segunda também cabe").unwrap();
        cache.commit(first.join().unwrap().unwrap().unwrap()).unwrap();
        cache.commit(second).unwrap();
    });
    let status = cache.status();
    assert_eq!((status.files, status.bytes, status.faults.space), (2, SIZE * 2, 0));
}
