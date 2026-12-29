use std::{
    fs,
    path::PathBuf,
    sync::{mpsc, Mutex},
    thread,
    time::Duration,
};

use dndicas_desktop::update::persistence::{Attempt, Ending, Saved, Store};
use semver::Version;

struct Folder(PathBuf);
impl Folder {
    fn new(name: &str) -> Self {
        let path = std::env::temp_dir().join(format!("dndicas-{name}-{}", std::process::id()));
        fs::create_dir_all(&path).unwrap();
        Self(path)
    }
}
impl Drop for Folder {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
fn trying(version: &str) -> Saved {
    Saved {
        scheduled: true,
        attempt: Some(Attempt { version: Version::parse(version).unwrap(), notes: "Novidades".into(), started: None }),
        outcome: None,
        measure: None,
    }
}

#[test]
fn guarda_e_recupera_a_tentativa() {
    let folder = Folder::new("guarda");
    let store = Store::new(&folder.0);
    assert_eq!(store.load(), Saved::default());
    store.save(|| trying("0.2.1")).unwrap();
    store.save(|| trying("0.2.2")).unwrap();
    assert_eq!(store.load(), trying("0.2.2"));
    assert_eq!(fs::read_dir(&folder.0).unwrap().count(), 1, "o rascunho não fica");
}

/// O reconhecimento do resultado anterior ainda está gravando quando uma instalação nova registra a tentativa dela.
#[test]
fn gravacao_atrasada_nao_apaga_a_tentativa_nova() {
    let folder = Folder::new("concorrente");
    let (store, state) = (Store::new(&folder.0), Mutex::new(Saved::default()));
    let (reading, started) = mpsc::channel();
    let (finished, second) = mpsc::channel();
    thread::scope(|scope| {
        let (store, state) = (&store, &state);
        scope.spawn(move || {
            store
                .save(|| {
                    let old = state.lock().unwrap().clone();
                    reading.send(()).unwrap();
                    // Sem fila, a outra gravação terminaria aqui dentro e seria coberta por esta.
                    assert!(second.recv_timeout(Duration::from_millis(300)).is_err(), "duas gravações ao mesmo tempo");
                    old
                })
                .unwrap();
        });
        started.recv().unwrap();
        *state.lock().unwrap() = trying("0.2.1");
        store.save(|| state.lock().unwrap().clone()).unwrap();
        let _ = finished.send(());
    });
    assert_eq!(store.load(), trying("0.2.1"));
}

#[test]
fn estado_corrompido_vale_como_nenhum() {
    let folder = Folder::new("corrompido");
    for text in ["", "{", r#"{"scheduled":"sim"}"#, r#"{"attempt":{"version":"x","notes":""}}"#] {
        fs::write(folder.0.join("atualizacao.json"), text).unwrap();
        assert_eq!(Store::new(&folder.0).load(), Saved::default(), "{text}");
    }
    assert!(Store::new(&folder.0.join("ausente")).save(Saved::default).is_err());
}

#[test]
fn so_a_versao_que_abriu_confirma_e_uma_vez() {
    let installed = |text| Version::parse(text).unwrap();
    let mut saved = trying("0.2.1");
    assert_eq!(saved.resolve(&installed("0.2.1")), Some(Ending::Confirmed));
    assert_eq!(saved.outcome.as_ref().unwrap().notes, "Novidades");
    assert_eq!(saved.resolve(&installed("0.2.1")), None);

    let mut stayed = trying("0.2.1");
    assert_eq!(stayed.resolve(&installed("0.2.0")), Some(Ending::NotCompleted));

    // A pessoa instalou outra à mão: as novidades guardadas não são dela.
    let mut other = trying("0.2.1");
    other.resolve(&installed("0.3.0"));
    let outcome = other.outcome.unwrap();
    assert_eq!((outcome.version, outcome.notes.as_str()), (installed("0.3.0"), ""));
}
