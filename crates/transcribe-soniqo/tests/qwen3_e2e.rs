use std::env;
use std::fs;
use std::path::PathBuf;
use std::thread;
use std::time::{Duration, Instant};

use transcribe_soniqo::{
    SoniqoModel, model_download_state, start_model_download, transcribe_file,
};

#[test]
#[ignore = "requires downloading Qwen3Small (~675 MB) and setting APLO_E2E_WAV / APLO_E2E_OUT"]
fn qwen3_e2e() {
    let wav_path = PathBuf::from(
        env::var("APLO_E2E_WAV").expect("APLO_E2E_WAV must be set to the input audio file path"),
    );
    let out_path = PathBuf::from(
        env::var("APLO_E2E_OUT").expect("APLO_E2E_OUT must be set to the output text file path"),
    );
    assert!(
        wav_path.exists(),
        "APLO_E2E_WAV does not exist: {}",
        wav_path.display()
    );

    let model = SoniqoModel::Qwen3Small;
    let initial_state = model_download_state(model).expect("failed to query model_download_state");
    println!(
        "[qwen3_e2e] initial state: status={} progress={:?} path={}",
        initial_state.status, initial_state.progress_percent, initial_state.local_path
    );

    if initial_state.status != "ready" {
        let download_started = Instant::now();
        let timeout = Duration::from_secs(40 * 60);
        start_model_download(model).expect("failed to start Qwen3Small model download");

        let mut last_logged = String::new();
        loop {
            thread::sleep(Duration::from_secs(5));
            let state = model_download_state(model).expect("failed to poll model_download_state");
            let summary = format!(
                "status={} progress={:?} file={:?}",
                state.status, state.progress_percent, state.current_file
            );
            if summary != last_logged {
                println!(
                    "[qwen3_e2e] download +{:.1}s: {}",
                    download_started.elapsed().as_secs_f64(),
                    summary
                );
                last_logged = summary;
            }

            if state.status == "ready" {
                println!(
                    "[qwen3_e2e] model ready after {:.1}s (path={})",
                    download_started.elapsed().as_secs_f64(),
                    state.local_path
                );
                break;
            }
            if state.status == "error" {
                panic!(
                    "Qwen3Small download failed after {:.1}s: {}",
                    download_started.elapsed().as_secs_f64(),
                    state.error.unwrap_or_else(|| "unknown error".to_string())
                );
            }
            if download_started.elapsed() > timeout {
                panic!(
                    "Qwen3Small download timed out after {}s (last state: {:?})",
                    timeout.as_secs(),
                    state
                );
            }
        }
    }

    let transcribe_started = Instant::now();
    let transcript = transcribe_file(model, &wav_path, Some("zh"))
        .expect("transcribe_file(Qwen3Small, zh) failed");
    let elapsed = transcribe_started.elapsed().as_secs_f64();
    let rtf = if transcript.duration_seconds > 0.0 {
        elapsed / transcript.duration_seconds
    } else {
        0.0
    };

    if let Some(parent) = out_path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).expect("failed to create output directory");
        }
    }
    fs::write(&out_path, &transcript.text).expect("failed to write transcript output");

    println!(
        "[qwen3_e2e] audio_s={:.1} transcribe_s={:.2} rtf={:.3} chars={} out={}",
        transcript.duration_seconds,
        elapsed,
        rtf,
        transcript.text.chars().count(),
        out_path.display()
    );
    assert!(
        !transcript.text.trim().is_empty(),
        "transcription result must not be empty"
    );
}
