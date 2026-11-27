use std::env;
use std::thread;
use std::time::{Duration, Instant};

use transcribe_soniqo::{
    DEFAULT_DOWNLOAD_SOURCE, SoniqoModel, model_download_state, set_download_source,
    start_model_download,
};

#[test]
#[ignore = "downloads Qwen3Small (~680 MB) over the network; set QWEN3_CACHE_DIR to isolate cache"]
fn qwen3_download_e2e() {
    let source = env::var("APLO_DOWNLOAD_SOURCE")
        .ok()
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| DEFAULT_DOWNLOAD_SOURCE.to_string());

    set_download_source(&source).expect("failed to set download source");
    println!("[qwen3_download_e2e] download_source={source}");

    let model = SoniqoModel::Qwen3Small;
    let initial = model_download_state(model).expect("failed to query model_download_state");
    println!(
        "[qwen3_download_e2e] initial state: status={} progress={:?} path={}",
        initial.status, initial.progress_percent, initial.local_path
    );

    let started = Instant::now();
    start_model_download(model).expect("failed to start Qwen3Small download");

    let timeout = Duration::from_secs(40 * 60);
    let mut last_summary = String::new();
    loop {
        thread::sleep(Duration::from_secs(1));
        let state = model_download_state(model).expect("failed to poll model_download_state");
        let summary = format!(
            "status={} progress={:?} file={:?}",
            state.status, state.progress_percent, state.current_file
        );
        if summary != last_summary {
            println!(
                "[qwen3_download_e2e] +{:.1}s {}",
                started.elapsed().as_secs_f64(),
                summary
            );
            last_summary = summary;
        }

        if state.status == "ready" {
            let elapsed = started.elapsed().as_secs_f64();
            println!(
                "[qwen3_download_e2e] ready in {:.1}s path={}",
                elapsed, state.local_path
            );
            break;
        }
        if state.status == "error" {
            panic!(
                "Qwen3Small download failed after {:.1}s: {}",
                started.elapsed().as_secs_f64(),
                state.error.unwrap_or_else(|| "unknown error".to_string())
            );
        }
        if started.elapsed() > timeout {
            panic!(
                "Qwen3Small download timed out after {}s (last state: {:?})",
                timeout.as_secs(),
                state
            );
        }
    }
}
