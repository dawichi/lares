// The app's own commands are declared here, so the capability ACL governs them like any plugin command:
// a command not granted in capabilities/ is denied.
fn main() {
    let commands = &[
        "vault_list",
        "vault_read_text",
        "vault_git_log",
        "vault_git_commit",
        "vault_git_diff",
        "launch_info",
        "settings_read",
        "settings_write",
        "open_external_link",
        "open_local_document",
        "self_test_report",
    ];
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(commands)),
    )
    .expect("tauri-build failed");
}
