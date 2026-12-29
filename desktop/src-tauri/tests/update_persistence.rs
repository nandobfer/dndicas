use std::{fs, path::PathBuf};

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
        attempt: Some(Attempt { version: Version::parse(version).unwrap(), notes: "Novidades".into() }),
        outcome: None,
    }
}

#[test]
fn guarda_e_recupera_a_tentativa() {
    let folder = Folder::new("guarda");
    let store = Store::new(&folder.0);
    assert_eq!(store.load(), Saved::default());
    store.save(&trying("0.2.1")).unwrap();
    store.save(&trying("0.2.2")).unwrap();
    assert_eq!(store.load(), trying("0.2.2"));
    assert_eq!(fs::read_dir(&folder.0).unwrap().count(), 1, "o rascunho não fica");
}

#[test]
fn estado_corrompido_vale_como_nenhum() {
    let folder = Folder::new("corrompido");
    for text in ["", "{", r#"{"scheduled":"sim"}"#, r#"{"attempt":{"version":"x","notes":""}}"#] {
        fs::write(folder.0.join("atualizacao.json"), text).unwrap();
        assert_eq!(Store::new(&folder.0).load(), Saved::default(), "{text}");
    }
    assert!(Store::new(&folder.0.join("ausente")).save(&Saved::default()).is_err());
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
