// Compiles the C++ facade (cpp/foundry_occt.cpp) and links it, and OCCT, dynamically.
//
// FOUNDRY_OCCT_PREFIX must name an OCCT installation (include/opencascade and lib/libTK*.so), as native/scripts/bootstrap.sh
// prepares one. The binary gets an rpath to that lib folder, so it runs against exactly that OCCT (and that prefix's
// libstdc++, which is at least as new as the one OCCT was built with) without LD_LIBRARY_PATH.
use std::env;
use std::path::PathBuf;

const OCCT_LIBRARIES: &[&str] = &[
    "TKernel", "TKMath", "TKG2d", "TKG3d", "TKGeomBase", "TKBRep", "TKGeomAlgo", "TKTopAlgo", "TKPrim", "TKBO", "TKBool",
    "TKFillet", "TKOffset", "TKShHealing", "TKMesh", "TKXSBase", "TKDESTEP",
];

fn main() {
    println!("cargo:rerun-if-env-changed=FOUNDRY_OCCT_PREFIX");
    println!("cargo:rerun-if-changed=cpp/foundry_occt.cpp");
    println!("cargo:rerun-if-changed=cpp/foundry_occt.h");
    let prefix = PathBuf::from(env::var("FOUNDRY_OCCT_PREFIX").expect(
        "FOUNDRY_OCCT_PREFIX is not set: run native/scripts/bootstrap.sh and use native/scripts/build.sh (docs/NATIVE.md)",
    ));
    let include = prefix.join("include").join("opencascade");
    let lib = prefix.join("lib");
    assert!(include.join("Standard_Version.hxx").exists(), "no OCCT headers in {}", include.display());
    assert!(lib.join("libTKernel.so").exists(), "no libTKernel.so in {}", lib.display());

    cc::Build::new()
        .cpp(true)
        .std("c++17")
        .opt_level(2)
        .include(&include)
        .file("cpp/foundry_occt.cpp")
        .flag_if_supported("-Wno-deprecated-declarations")
        .flag_if_supported("-Wno-unused-parameter")
        .compile("foundry_occt");

    println!("cargo:rustc-link-search=native={}", lib.display());
    for name in OCCT_LIBRARIES {
        println!("cargo:rustc-link-lib=dylib={name}");
    }
    println!("cargo:rustc-link-lib=dylib=stdc++");
    println!("cargo:rustc-link-arg=-Wl,--disable-new-dtags");
    println!("cargo:rustc-link-arg=-Wl,-rpath,{}", lib.display());
    println!("cargo:rustc-link-arg=-Wl,-rpath-link,{}", lib.display());
    println!("cargo:occt_prefix={}", prefix.display());
}
