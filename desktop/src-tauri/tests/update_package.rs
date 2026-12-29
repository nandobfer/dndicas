//! Confere o que `scripts/desktop/manifest.mjs` gerou, com as mesmas políticas do aplicativo instalado. Precisa dos arquivos:
//! `cargo test --test update_package -- --ignored`, com a pasta em `DNDICAS_UPDATE_FOLDER`.

use std::{env, fs, path::PathBuf};

use dndicas_desktop::update::{
    channel::Distribution,
    diagnostics::Failure,
    manifest::{read, Verdict},
};
use semver::Version;

fn var(name: &str) -> String {
    env::var(name).unwrap_or_else(|_| panic!("falta {name}"))
}

#[test]
#[ignore = "usa os arquivos gerados no empacotamento"]
fn o_pacote_gerado_e_aceito_e_o_adulterado_nao() {
    let folder = PathBuf::from(var("DNDICAS_UPDATE_FOLDER"));
    let (channel, key) = (var("DNDICAS_DESKTOP_CHANNEL"), var("DNDICAS_DESKTOP_UPDATE_KEY"));
    let address = env::var("DNDICAS_DESKTOP_UPDATE_URL").unwrap_or_default();
    let distribution = Distribution::parse(&channel, &key, &address).unwrap().unwrap();
    let manifest = fs::read(folder.join("atualizacao.json")).unwrap();

    let before = Version::parse("0.0.1").unwrap();
    let Ok(Verdict::Newer(release)) = read(&manifest, &distribution, &before) else { panic!("o manifesto não foi aceito") };
    let mut package = fs::read(folder.join(release.url.path_segments().unwrap().next_back().unwrap())).unwrap();
    assert_eq!(release.check_package(&package, &distribution.key), Ok(()));
    assert_eq!(read(&manifest, &distribution, &release.version), Ok(Verdict::Same));
    assert_eq!(read(&manifest, &distribution, &Version::new(999, 0, 0)), Ok(Verdict::Older));

    let middle = package.len() / 2;
    package[middle] ^= 1;
    assert_eq!(release.check_package(&package, &distribution.key), Err(Failure::Signature));

    // Chave de outro canal, também gerada pelo `tauri signer generate`.
    let other = Distribution { key: var("DNDICAS_OTHER_UPDATE_KEY"), ..distribution };
    assert_eq!(read(&manifest, &other, &before), Err(Failure::Signature));
}
