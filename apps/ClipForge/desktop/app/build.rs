fn main() {
    // The version and the name have one home each: package.json and brand/brand.json.
    for (file, key, var) in [("../../package.json", "version", "APP_VERSION"), ("../../brand/brand.json", "name", "APP_NAME")] {
        println!("cargo:rerun-if-changed={file}");
        let v: serde_json::Value = serde_json::from_slice(&std::fs::read(file).expect(file)).expect(file);
        println!("cargo:rustc-env={var}={}", v[key].as_str().expect(key));
    }
    println!("cargo:rerun-if-changed=../../dist");
    #[cfg(feature = "window")]
    tauri_build::build();
}
