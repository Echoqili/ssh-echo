fn main() {
    // Embedded assets (including the version banner) must be refreshed after Vite builds.
    println!("cargo:rerun-if-changed=../dist");
    let msvc = std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc");
    let attributes = if msvc {
        // Link one shared manifest into app, integration and lib-test binaries.
        // Leaving the resource manifest enabled would embed resource #1 twice.
        tauri_build::Attributes::new().windows_attributes(
            tauri_build::WindowsAttributes::new_without_app_manifest(),
        )
    } else {
        tauri_build::Attributes::new()
    };
    tauri_build::try_build(attributes).expect("build Tauri resources");
    // Native Tauri test executables need the same Common Controls version as
    // the app; otherwise Windows cannot resolve TaskDialogIndirect at startup.
    if msvc {
        println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
        let manifest = std::path::PathBuf::from(std::env::var_os("CARGO_MANIFEST_DIR").unwrap())
            .join("tests/ssh_live.manifest");
        println!("cargo:rerun-if-changed={}", manifest.display());
        println!("cargo:rustc-link-arg=/MANIFESTINPUT:{}", manifest.display());
    }
}
