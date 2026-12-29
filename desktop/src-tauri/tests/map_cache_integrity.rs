//! Arquivo adulterado, índice perdido e encerramento no meio de uma gravação.

mod cache_support;

use std::fs;

use cache_support::*;
use dndicas_desktop::contracts::Refusal;

fn damaged(change: impl Fn(Vec<u8>) -> Vec<u8>) {
    let lab = Lab::new();
    let cache = lab.open();
    save(&cache, "cena:image", "\"1\"", MAP).unwrap();
    let file = lab.files().remove(0);
    fs::write(&file, change(fs::read(&file).unwrap())).unwrap();
    assert_eq!(cache.read(&at("cena:image"), "\"1\"", KEY), Err(Refusal::Failed));
    assert_eq!(cache.find(&at("cena:image")).unwrap().entry, None);
    assert!(lab.files().is_empty());
    let status = cache.status();
    assert_eq!((status.faults.integrity, status.discards.corrupt), (1, 1));
    // A recuperação pela rede guarda de novo.
    save(&cache, "cena:image", "\"1\"", MAP).unwrap();
    assert_eq!(cache.read(&at("cena:image"), "\"1\"", KEY).unwrap(), MAP);
}

#[test]
fn arquivo_trocado_truncado_ou_vazio_e_descartado() {
    damaged(|mut body| {
        *body.last_mut().unwrap() ^= 1;
        body
    });
    damaged(|body| body[..body.len() - 5].to_vec());
    damaged(|_| Vec::new());
    damaged(|body| body.into_iter().rev().collect());
}

#[test]
fn arquivo_que_sumiu_conta_como_falha_de_leitura() {
    let lab = Lab::new();
    let cache = lab.open();
    save(&cache, "cena:image", "\"1\"", MAP).unwrap();
    fs::remove_file(lab.files().remove(0)).unwrap();
    assert_eq!(cache.read(&at("cena:image"), "\"1\"", KEY), Err(Refusal::Failed));
    assert_eq!((cache.status().faults.read, cache.status().files), (1, 0));
}

#[test]
fn a_abertura_apaga_provisorios_orfaos_e_pastas_de_outro_endereco() {
    let lab = Lab::new();
    save(&lab.open(), "cena:image", "\"1\"", MAP).unwrap();
    let kept = lab.files();
    fs::write(lab.folder.join("0123.parte"), b"meio").unwrap();
    fs::write(lab.folder.join("f".repeat(32)), b"orfao").unwrap();
    let other = lab.folder.with_file_name("outro");
    fs::create_dir_all(&other).unwrap();
    fs::write(other.join("x"), b"x").unwrap();
    let cache = lab.open();
    assert_eq!(lab.files(), kept);
    assert!(!other.exists());
    assert_eq!(cache.status().files, 1);
}

#[test]
fn indice_invalido_ou_de_outra_versao_descarta_tudo_sem_impedir_o_uso() {
    let version = |text: String| text.replacen("\"version\":1", "\"version\":2", 1);
    let escape = |text: String| {
        let mut value: serde_json::Value = serde_json::from_str(&text).unwrap();
        value["entries"][0]["file"] = "../../segredo".into();
        value.to_string()
    };
    for change in [Box::new(|_| "{".into()) as Box<dyn Fn(String) -> String>, Box::new(version), Box::new(escape)] {
        let lab = Lab::new();
        save(&lab.open(), "cena:image", "\"1\"", MAP).unwrap();
        let index = lab.folder.join("indice.json");
        fs::write(&index, change(fs::read_to_string(&index).unwrap())).unwrap();
        let cache = lab.open();
        assert_eq!((cache.status().files, cache.status().faults.index), (0, 1));
        assert!(lab.files().is_empty());
        save(&cache, "cena:image", "\"1\"", MAP).unwrap();
    }
}

#[test]
fn sem_gravar_o_indice_nada_e_aproveitado_ate_ele_voltar() {
    let lab = Lab::new();
    let cache = lab.open();
    save(&cache, "a:image", "\"1\"", MAP).unwrap();
    // Uma pasta no lugar do provisório do índice impede a gravação.
    let obstacle = lab.folder.join("indice.parte");
    fs::create_dir(&obstacle).unwrap();
    assert!(save(&cache, "b:image", "\"2\"", MAP).is_err());
    assert!(!cache.status().available);
    assert_eq!(cache.find(&at("a:image")).unwrap().entry, None);
    assert!(!lab.folder.join("indice.json").exists(), "a próxima abertura também não aproveita");
    fs::remove_dir(&obstacle).unwrap();
    cache.maintain();
    assert!(cache.status().available);
    assert!(cache.find(&at("a:image")).unwrap().entry.is_some());
}

#[test]
fn o_que_o_sistema_nao_deixa_apagar_fica_pendente_e_sai_depois() {
    let lab = Lab::new();
    let cache = lab.open();
    save(&cache, "a:image", "\"1\"", MAP).unwrap();
    // Uma pasta no lugar do arquivo faz `remove_file` falhar, como um arquivo preso no Windows.
    let file = lab.files().remove(0);
    fs::remove_file(&file).unwrap();
    fs::create_dir(&file).unwrap();
    let status = cache.clear();
    assert_eq!((status.files, status.pending), (0, 1));
    assert_eq!(cache.find(&at("a:image")).unwrap().entry, None, "o aproveitamento já está bloqueado");
    fs::remove_dir(&file).unwrap();
    assert_eq!(cache.clear().pending, 0);
}
