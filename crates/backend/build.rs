//! Build script. It gives the target triple to the code, for the sidecar file names.

fn main() {
    let target = std::env::var("TARGET").expect("Cargo sets TARGET for build scripts");
    println!("cargo:rustc-env=PANELSCRIBE_TARGET_TRIPLE={target}");
    println!("cargo:rerun-if-changed=build.rs");
}
