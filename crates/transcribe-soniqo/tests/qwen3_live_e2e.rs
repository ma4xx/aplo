use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Instant;

use transcribe_soniqo::{LiveTranscriptionSession, SoniqoModel, TranscriptSource};

const SAMPLE_RATE: usize = 16_000;
const CHUNK_SAMPLES: usize = SAMPLE_RATE / 10; // 100 ms

fn load_wav_mono_16k(path: &Path) -> Vec<f32> {
    let bytes = fs::read(path).expect("failed to read APLO_E2E_WAV");
    assert!(
        bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WAVE",
        "unsupported WAV header: {}",
        path.display()
    );

    let mut offset = 12usize;
    let mut audio_format = 0u16;
    let mut channels = 0u16;
    let mut sample_rate = 0u32;
    let mut bits_per_sample = 0u16;
    let mut data_slice: Option<&[u8]> = None;

    while offset + 8 <= bytes.len() {
        let chunk_id = &bytes[offset..offset + 4];
        let chunk_size = u32::from_le_bytes([
            bytes[offset + 4],
            bytes[offset + 5],
            bytes[offset + 6],
            bytes[offset + 7],
        ]) as usize;
        offset += 8;
        let chunk_end = offset
            .checked_add(chunk_size)
            .filter(|end| *end <= bytes.len())
            .expect("truncated WAV chunk");
        let payload = &bytes[offset..chunk_end];

        if chunk_id == b"fmt " {
            assert!(payload.len() >= 16, "truncated WAV fmt chunk");
            audio_format = u16::from_le_bytes([payload[0], payload[1]]);
            channels = u16::from_le_bytes([payload[2], payload[3]]);
            sample_rate = u32::from_le_bytes([payload[4], payload[5], payload[6], payload[7]]);
            bits_per_sample = u16::from_le_bytes([payload[14], payload[15]]);
        } else if chunk_id == b"data" {
            data_slice = Some(payload);
            break;
        }

        offset = chunk_end + (chunk_size % 2);
    }

    assert_eq!(sample_rate, SAMPLE_RATE as u32, "expected 16 kHz WAV");
    assert_eq!(channels, 1, "expected mono WAV");
    let data = data_slice.expect("missing WAV data chunk");

    match (audio_format, bits_per_sample) {
        (1, 16) => data
            .chunks_exact(2)
            .map(|frame| i16::from_le_bytes([frame[0], frame[1]]) as f32 / i16::MAX as f32)
            .collect(),
        (3, 32) => data
            .chunks_exact(4)
            .map(|frame| f32::from_le_bytes([frame[0], frame[1], frame[2], frame[3]]))
            .collect(),
        _ => panic!(
            "unsupported WAV format={} bits_per_sample={}",
            audio_format, bits_per_sample
        ),
    }
}

#[test]
#[ignore = "requires Qwen3Small + SileroVAD models and setting APLO_E2E_WAV / APLO_E2E_OUT"]
fn qwen3_live_e2e() {
    let wav_path = PathBuf::from(
        env::var("APLO_E2E_WAV").expect("APLO_E2E_WAV must be set to the input 16kHz mono WAV"),
    );
    let out_path = PathBuf::from(
        env::var("APLO_E2E_OUT").expect("APLO_E2E_OUT must be set to the output text file path"),
    );
    assert!(
        wav_path.exists(),
        "APLO_E2E_WAV does not exist: {}",
        wav_path.display()
    );

    let samples = load_wav_mono_16k(&wav_path);
    let audio_seconds = samples.len() as f64 / SAMPLE_RATE as f64;
    println!(
        "[qwen3_live_e2e] loaded wav={} samples={} duration_s={:.2}",
        wav_path.display(),
        samples.len(),
        audio_seconds
    );

    let start_started = Instant::now();
    let mut session = LiveTranscriptionSession::start(SoniqoModel::Qwen3Small)
        .expect("LiveTranscriptionSession::start(Qwen3Small) failed");
    println!(
        "[qwen3_live_e2e] session started in {:.2}s",
        start_started.elapsed().as_secs_f64()
    );

    let mut utterances: Vec<String> = Vec::new();
    let mut append_latencies_ms: Vec<f64> = Vec::new();

    for chunk in samples.chunks(CHUNK_SAMPLES) {
        let t0 = Instant::now();
        let partials = session
            .append(TranscriptSource::Microphone, chunk)
            .expect("live append failed");
        let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;

        let finals: Vec<String> = partials
            .into_iter()
            .filter(|partial| partial.is_final)
            .map(|partial| partial.text.trim().to_string())
            .filter(|text| !text.is_empty())
            .collect();

        if !finals.is_empty() {
            append_latencies_ms.push(elapsed_ms);
            utterances.extend(finals);
        }
    }

    let t0 = Instant::now();
    let tail_partials = session
        .finalize(TranscriptSource::Microphone)
        .expect("live finalize failed");
    let finalize_ms = t0.elapsed().as_secs_f64() * 1000.0;
    let tail_finals: Vec<String> = tail_partials
        .into_iter()
        .filter(|partial| partial.is_final)
        .map(|partial| partial.text.trim().to_string())
        .filter(|text| !text.is_empty())
        .collect();
    if !tail_finals.is_empty() {
        append_latencies_ms.push(finalize_ms);
        utterances.extend(tail_finals);
    }

    session.stop().expect("live stop failed");

    let combined = utterances.join("\n");
    if let Some(parent) = out_path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).expect("failed to create output directory");
        }
    }
    fs::write(&out_path, &combined).expect("failed to write transcript output");

    assert!(
        !utterances.is_empty(),
        "expected at least one final utterance from Qwen3Small live session"
    );

    let mut sorted = append_latencies_ms.clone();
    sorted.sort_by(|a, b| a.total_cmp(b));
    let mean_ms = append_latencies_ms.iter().sum::<f64>() / append_latencies_ms.len() as f64;
    let p90_idx = ((sorted.len() as f64 * 0.9).ceil() as usize)
        .saturating_sub(1)
        .min(sorted.len() - 1);
    let p90_ms = sorted[p90_idx];
    let max_ms = *sorted.last().unwrap();

    println!(
        "[qwen3_live_e2e] utterances={} chars={} mean_ms={:.1} p90_ms={:.1} max_ms={:.1} out={}",
        utterances.len(),
        combined.chars().count(),
        mean_ms,
        p90_ms,
        max_ms,
        out_path.display()
    );
}
