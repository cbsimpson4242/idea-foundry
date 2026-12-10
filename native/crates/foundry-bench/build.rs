// Link arguments of a dependency's build script do not reach this binary, so the rpath to the OCCT lib folder is set here
// from the prefix foundry-kernel reports (its `links` metadata), and the prefix's folder name is kept as a label.
use std::path::Path;

fn main() {
    println!("cargo:rerun-if-env-changed=FOUNDRY_OCCT_PREFIX");
    let prefix = std::env::var("DEP_FOUNDRY_OCCT_OCCT_PREFIX").expect("foundry-kernel did not report its OCCT prefix");
    // DT_RPATH (--disable-new-dtags), not DT_RUNPATH: it also applies when OCCT's libraries load each other, which a
    // source-built OCCT (unlike conda-forge's, which carry $ORIGIN) needs.
    println!("cargo:rustc-link-arg=-Wl,--disable-new-dtags");
    println!("cargo:rustc-link-arg=-Wl,-rpath,{prefix}/lib");
    let label = Path::new(&prefix).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    println!("cargo:rustc-env=FOUNDRY_OCCT_LABEL={label}");
}
