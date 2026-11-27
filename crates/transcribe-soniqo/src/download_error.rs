const ANONYMOUS_DOWNLOAD_FAILED: &str =
    "Couldn't download this on-device model. Check your internet connection and try again.";

pub const DOWNLOAD_ERROR_PREFIX_NETWORK: &str = "Network error: ";
pub const DOWNLOAD_ERROR_PREFIX_TIMEOUT: &str = "Download timed out: ";
pub const DOWNLOAD_ERROR_PREFIX_VERIFICATION: &str = "Verification failed: ";
pub const DOWNLOAD_ERROR_PREFIX_DISK_WRITE: &str = "Disk write failed: ";

const KNOWN_ERROR_PREFIXES: [&str; 4] = [
    DOWNLOAD_ERROR_PREFIX_NETWORK,
    DOWNLOAD_ERROR_PREFIX_TIMEOUT,
    DOWNLOAD_ERROR_PREFIX_VERIFICATION,
    DOWNLOAD_ERROR_PREFIX_DISK_WRITE,
];

pub(crate) fn user_facing_download_error(error: &str) -> String {
    if is_huggingface_auth_error(error) {
        return ANONYMOUS_DOWNLOAD_FAILED.to_string();
    }

    if KNOWN_ERROR_PREFIXES
        .iter()
        .any(|prefix| error.starts_with(prefix))
    {
        return error.to_string();
    }

    let lower = error.to_ascii_lowercase();
    if is_disk_write_error(&lower) {
        return format!("{DOWNLOAD_ERROR_PREFIX_DISK_WRITE}{error}");
    }
    if is_verification_error(&lower) {
        return format!("{DOWNLOAD_ERROR_PREFIX_VERIFICATION}{error}");
    }
    if is_timeout_error(&lower) {
        return format!("{DOWNLOAD_ERROR_PREFIX_TIMEOUT}{error}");
    }
    if is_network_error(&lower) {
        return format!("{DOWNLOAD_ERROR_PREFIX_NETWORK}{error}");
    }

    error.to_string()
}

fn is_huggingface_auth_error(error: &str) -> bool {
    let lower = error.to_ascii_lowercase();
    lower.contains("authentication required")
        || lower.contains("hugging face token")
        || lower.contains("huggingface token")
}

fn is_disk_write_error(lower: &str) -> bool {
    lower.contains("no space left")
        || lower.contains("not enough disk space")
        || lower.contains("not enough space")
        || lower.contains("disk full")
        || lower.contains("enospc")
        || lower.contains("nsfilewriteoutofspace")
        || lower.contains("failed to write")
        || lower.contains("cannot write")
        || lower.contains("could not create temporary file")
        || lower.contains("could not finalize")
}

fn is_verification_error(lower: &str) -> bool {
    lower.contains("checksum mismatch")
        || lower.contains("sha-256 mismatch")
        || lower.contains("sha256 mismatch")
        || lower.contains("hash mismatch")
        || lower.contains("size mismatch")
        || lower.contains("verification failed")
}

fn is_timeout_error(lower: &str) -> bool {
    lower.contains("timed out")
        || lower.contains("timeout")
        || lower.contains("download stalled")
        || lower.contains("no progress in")
        || lower.contains("no data received")
}

fn is_network_error(lower: &str) -> bool {
    lower.contains("not connected to the internet")
        || lower.contains("no internet connection")
        || lower.contains("network unavailable")
        || lower.contains("network connection was lost")
        || lower.contains("cannot find host")
        || lower.contains("cannot connect to host")
        || lower.contains("could not connect to")
        || lower.contains("connection refused")
        || lower.contains("connection interrupted")
        || lower.contains("dns lookup failed")
        || lower.contains("offline")
        || lower.contains("secure connection failed")
}

#[cfg(test)]
mod tests {
    use super::{
        ANONYMOUS_DOWNLOAD_FAILED, DOWNLOAD_ERROR_PREFIX_DISK_WRITE,
        DOWNLOAD_ERROR_PREFIX_NETWORK, DOWNLOAD_ERROR_PREFIX_TIMEOUT,
        DOWNLOAD_ERROR_PREFIX_VERIFICATION, user_facing_download_error,
    };

    #[test]
    fn rewrites_only_hub_auth_errors() {
        assert_eq!(
            user_facing_download_error(
                "Failed to download: aufklarer/Parakeet-TDT-v3-CoreML-INT8-30s after 5 attempts (target: /Users/adam/Library/Caches/qwen3-speech-models/aufklarer/Parakeet-TDT-v3-CoreML-INT8-30s): Authentication required. Please provide a valid Hugging Face token."
            ),
            ANONYMOUS_DOWNLOAD_FAILED
        );

        assert_eq!(
            user_facing_download_error("Downloaded Soniqo Parakeet Batch files are incomplete."),
            "Downloaded Soniqo Parakeet Batch files are incomplete."
        );
    }

    #[test]
    fn classifies_stable_download_error_prefixes() {
        assert_eq!(
            user_facing_download_error("The Internet connection appears to be offline."),
            format!(
                "{DOWNLOAD_ERROR_PREFIX_NETWORK}The Internet connection appears to be offline."
            )
        );
        assert_eq!(
            user_facing_download_error("Download stalled for model: no progress in 60s"),
            format!(
                "{DOWNLOAD_ERROR_PREFIX_TIMEOUT}Download stalled for model: no progress in 60s"
            )
        );
        assert_eq!(
            user_facing_download_error("Checksum mismatch for model.safetensors: expected a, got b"),
            format!(
                "{DOWNLOAD_ERROR_PREFIX_VERIFICATION}Checksum mismatch for model.safetensors: expected a, got b"
            )
        );
        assert_eq!(
            user_facing_download_error("No space left on device (ENOSPC)"),
            format!("{DOWNLOAD_ERROR_PREFIX_DISK_WRITE}No space left on device (ENOSPC)")
        );
    }

    #[test]
    fn preserves_already_prefixed_errors_without_duplication() {
        let already = format!("{DOWNLOAD_ERROR_PREFIX_VERIFICATION}SHA-256 mismatch for config.json.");
        assert_eq!(user_facing_download_error(&already), already);

        let disk = format!("{DOWNLOAD_ERROR_PREFIX_DISK_WRITE}Not enough disk space.");
        assert_eq!(user_facing_download_error(&disk), disk);

        let timeout = format!("{DOWNLOAD_ERROR_PREFIX_TIMEOUT}No data received for 60s.");
        assert_eq!(user_facing_download_error(&timeout), timeout);

        let network = format!("{DOWNLOAD_ERROR_PREFIX_NETWORK}No internet connection.");
        assert_eq!(user_facing_download_error(&network), network);
    }
}
