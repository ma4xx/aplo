import AudioCommon
import CoreML
import Foundation
import OmnilingualASR
import ParakeetASR
import ParakeetStreamingASR
import Qwen3ASR
import SpeechVAD
import SwiftRs

private enum SoniqoBridgeError: LocalizedError {
  case message(String)

  var errorDescription: String? {
    switch self {
    case .message(let message):
      return message
    }
  }
}

private let soniqoFileTranscriptionSampleRate = 16_000
private let parakeetBatchMinimumChunkSeconds = 20.0
private let parakeetBatchMaximumChunkSeconds = 29.5
private let qwen3BatchChunkSeconds = 600.0
private let qwen3BatchChunkSearchExpandSeconds = 5.0
private let qwen3BatchChunkEnergyWindowSeconds = 0.1
private let qwen3BatchMaxTokensPerChunk = 8192
private let qwen3BatchNoRepeatNgramSize = 6
private let qwen3LiveSampleRate = 16_000
private let qwen3LiveMinSilenceSeconds: Float = 0.5
private let qwen3LiveMinSpeechSeconds: Float = 0.25
private let qwen3LivePreRollSeconds = 0.2
private let qwen3LivePostRollSeconds = 0.15
private let qwen3LiveMaxUtteranceSeconds = 30.0
private let qwen3LiveForceSplitSearchSeconds = 1.5
private let qwen3LiveForceSplitWindowSeconds = 0.1
private let qwen3LiveIdleRetentionSeconds = 1.0
private let sileroVadRepo = SileroVADModel.defaultModelId
private let community1DiarizationRepo = Community1DiarizationPipeline.defaultModelId

private let qwen3LanguageCodeToName: [String: String] = [
  "ar": "Arabic",
  "cs": "Czech",
  "da": "Danish",
  "de": "German",
  "el": "Greek",
  "en": "English",
  "es": "Spanish",
  "fa": "Persian",
  "fi": "Finnish",
  "fil": "Filipino",
  "fr": "French",
  "hi": "Hindi",
  "hu": "Hungarian",
  "id": "Indonesian",
  "it": "Italian",
  "ja": "Japanese",
  "ko": "Korean",
  "mk": "Macedonian",
  "ms": "Malay",
  "nl": "Dutch",
  "pl": "Polish",
  "pt": "Portuguese",
  "ro": "Romanian",
  "ru": "Russian",
  "sv": "Swedish",
  "th": "Thai",
  "tl": "Filipino",
  "tr": "Turkish",
  "vi": "Vietnamese",
  "yue": "Cantonese",
  "zh": "Chinese",
]

private let qwen3LowercaseNameToCanonical: [String: String] = Dictionary(
  qwen3LanguageCodeToName.values.map { ($0.lowercased(), $0) },
  uniquingKeysWith: { first, _ in first }
)

private let qwen3NoSpaceLanguages: Set<String> = ["Chinese", "Cantonese", "Japanese"]

private func normalizeQwen3Language(_ language: String?) -> String? {
  guard let trimmed = language?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty
  else {
    return nil
  }

  let normalized = trimmed.lowercased().replacingOccurrences(of: "_", with: "-")
  if let canonical = qwen3LowercaseNameToCanonical[normalized] {
    return canonical
  }

  let subtags = normalized.split(separator: "-", maxSplits: 2, omittingEmptySubsequences: true)
  if subtags.count >= 2, subtags[0] == "zh", subtags[1] == "yue" {
    return "Cantonese"
  }
  if let primary = subtags.first, let mapped = qwen3LanguageCodeToName[String(primary)] {
    return mapped
  }

  return trimmed
}

private func isLatinOrDigit(_ scalar: UnicodeScalar) -> Bool {
  (scalar.value >= 0x30 && scalar.value <= 0x39)
    || (scalar.value >= 0x41 && scalar.value <= 0x5A)
    || (scalar.value >= 0x61 && scalar.value <= 0x7A)
}

private enum SpeechModelKind: String, CaseIterable {
  case parakeetStreaming = "soniqo-parakeet-streaming"
  case parakeetBatch = "soniqo-parakeet-batch"
  case omnilingual = "soniqo-omnilingual"
  case qwen3Small = "soniqo-qwen3-small"

  static func resolve(_ identifier: String) -> Self? {
    Self(rawValue: identifier) ?? Self.allCases.first(where: { $0.repo == identifier })
  }

  var label: String {
    switch self {
    case .parakeetStreaming:
      return "Soniqo Parakeet Streaming"
    case .parakeetBatch:
      return "Soniqo Parakeet Batch"
    case .omnilingual:
      return "Soniqo Omnilingual"
    case .qwen3Small:
      return "Soniqo Qwen3 0.6B"
    }
  }

  var repo: String {
    switch self {
    case .parakeetStreaming:
      return "aufklarer/Parakeet-EOU-120M-CoreML-INT8"
    case .parakeetBatch:
      return "aufklarer/Parakeet-TDT-v3-CoreML-INT8-30s"
    case .omnilingual:
      return "aufklarer/Omnilingual-ASR-CTC-300M-CoreML-INT8-10s"
    case .qwen3Small:
      return "aufklarer/Qwen3-ASR-0.6B-MLX-4bit"
    }
  }

  var isStreamingCapable: Bool {
    self == .parakeetStreaming || self == .qwen3Small
  }

  var fileTranscriptionChunkSeconds: Double? {
    switch self {
    case .parakeetStreaming:
      return nil
    case .parakeetBatch:
      return parakeetBatchMaximumChunkSeconds
    case .omnilingual:
      return 35
    case .qwen3Small:
      return qwen3BatchChunkSeconds
    }
  }

  var usesLowEnergyChunking: Bool {
    switch self {
    case .qwen3Small:
      return true
    case .parakeetStreaming, .parakeetBatch, .omnilingual:
      return false
    }
  }

  var minimumFileTranscriptionChunkSeconds: Double? {
    switch self {
    case .parakeetBatch:
      return parakeetBatchMinimumChunkSeconds
    case .parakeetStreaming, .omnilingual, .qwen3Small:
      return nil
    }
  }

  var maximumFileTranscriptionChunkSeconds: Double? {
    switch self {
    case .parakeetBatch:
      return parakeetBatchMaximumChunkSeconds
    case .parakeetStreaming, .omnilingual, .qwen3Small:
      return nil
    }
  }

  func cacheDirectoryURL() throws -> URL {
    try HuggingFaceDownloader.getCacheDirectory(for: repo)
  }

  func cacheDirectoryPath() -> String {
    (try? cacheDirectoryURL().path) ?? ""
  }

  func filesReady() -> Bool {
    switch self {
    case .parakeetBatch:
      return speechFilesReady() && Self.community1FilesReady()
    case .qwen3Small:
      return speechFilesReady() && Self.sileroVadFilesReady()
    case .parakeetStreaming, .omnilingual:
      return speechFilesReady()
    }
  }

  private func speechFilesReady() -> Bool {
    guard let directory = try? cacheDirectoryURL() else {
      return false
    }

    switch self {
    case .parakeetStreaming, .parakeetBatch:
      return Self.regularFileExists(at: directory.appendingPathComponent("config.json"))
        && Self.regularFileExists(at: directory.appendingPathComponent("vocab.json"))
        && Self.compiledCoreMLModelReady(at: directory.appendingPathComponent("encoder.mlmodelc"))
        && Self.compiledCoreMLModelReady(at: directory.appendingPathComponent("decoder.mlmodelc"))
        && Self.compiledCoreMLModelReady(at: directory.appendingPathComponent("joint.mlmodelc"))
    case .omnilingual:
      return Self.regularFileExists(at: directory.appendingPathComponent("config.json"))
        && Self.regularFileExists(at: directory.appendingPathComponent("tokenizer.model"))
        && Self.compiledCoreMLModelReady(
          at: directory.appendingPathComponent("omnilingual-ctc-300m-int8.mlmodelc")
        )
    case .qwen3Small:
      return Self.regularFileExists(at: directory.appendingPathComponent("vocab.json"))
        && Self.regularFileExists(at: directory.appendingPathComponent("merges.txt"))
        && Self.regularFileExists(at: directory.appendingPathComponent("tokenizer_config.json"))
        && Self.directoryContainsFile(withExtension: "safetensors", in: directory)
    }
  }

  func load(progressHandler: ((Double, String) -> Void)?) async throws -> LoadedSpeechModel {
    let offlineMode = speechFilesReady()

    switch self {
    case .parakeetStreaming:
      // speech-swift's streaming loader always contacts HuggingFace unless
      // offlineMode is set; live start must keep working from the local cache.
      return .streaming(
        try await ParakeetStreamingASRModel.fromPretrained(
          modelId: repo,
          offlineMode: offlineMode,
          progressHandler: progressHandler
        )
      )
    case .parakeetBatch:
      let model = try await ParakeetASRModel.fromPretrained(
        modelId: repo,
        offlineMode: offlineMode,
        progressHandler: { fraction, status in
          progressHandler?(fraction * 0.9, status)
        }
      )
      let diarizer = try await Community1DiarizationPipeline.fromPretrained(
        modelId: community1DiarizationRepo,
        offlineMode: Self.community1FilesReady(),
        computeUnits: .cpuOnly,
        progressHandler: { fraction, status in
          progressHandler?(0.9 + fraction * 0.1, status)
        }
      )
      return .parakeetBatch(
        model,
        diarizer
      )
    case .omnilingual:
      return .omnilingual(
        try await OmnilingualASRModel.fromPretrained(
          modelId: repo,
          offlineMode: offlineMode,
          progressHandler: progressHandler
        )
      )
    case .qwen3Small:
      let model = try await Qwen3ASRModel.fromPretrained(
        modelId: repo,
        offlineMode: offlineMode,
        progressHandler: { fraction, status in
          progressHandler?(fraction * 0.98, status)
        }
      )
      let vad = try await SileroVADModel.fromPretrained(
        modelId: sileroVadRepo,
        engine: .mlx,
        offlineMode: Self.sileroVadFilesReady(),
        progressHandler: { fraction, status in
          progressHandler?(0.98 + fraction * 0.02, status)
        }
      )
      return .qwen3(model, vad)
    }
  }

  func downloadAssets(
    downloadSource: String = Qwen3DownloadSource.defaultSetting,
    progressHandler: ((Double, String) -> Void)?
  ) async throws {
    if self == .qwen3Small {
      let directory = try cacheDirectoryURL()
      let vadDirectory = try HuggingFaceDownloader.getCacheDirectory(
        for: sileroVadRepo
      )
      try await Qwen3ModelDownloader.downloadQwen3Small(
        asrDirectory: directory,
        vadDirectory: vadDirectory,
        sourceSetting: downloadSource,
        progressHandler: progressHandler
      )
      guard filesReady() else {
        throw SoniqoBridgeError.message("Downloaded \(label) files are incomplete.")
      }
      return
    }

    let directory = try cacheDirectoryURL()
    let speechWeight: Double
    switch self {
    case .parakeetBatch:
      speechWeight = 0.9
    case .qwen3Small:
      speechWeight = 0.98
    case .parakeetStreaming, .omnilingual:
      speechWeight = 1.0
    }
    try await HuggingFaceDownloader.downloadWeights(
      modelId: repo,
      to: directory,
      additionalFiles: additionalDownloadFiles,
      offlineMode: speechFilesReady()
    ) { fraction in
      progressHandler?(fraction * speechWeight, "Downloading \(label)...")
    }

    if self == .parakeetBatch {
      let diarizationDirectory = try HuggingFaceDownloader.getCacheDirectory(
        for: community1DiarizationRepo
      )
      try await HuggingFaceDownloader.downloadWeights(
        modelId: community1DiarizationRepo,
        to: diarizationDirectory,
        additionalFiles: [
          "segmentation.mlmodelc/**",
          "embedding.mlmodelc/**",
          "plda.safetensors",
          "config.json",
        ],
        offlineMode: Self.community1FilesReady()
      ) { fraction in
        progressHandler?(0.9 + fraction * 0.1, "Downloading speaker model...")
      }
    }

    guard filesReady() else {
      throw SoniqoBridgeError.message("Downloaded \(label) files are incomplete.")
    }
  }

  private var additionalDownloadFiles: [String] {
    switch self {
    case .parakeetStreaming, .parakeetBatch:
      return [
        "encoder.mlmodelc/**",
        "decoder.mlmodelc/**",
        "joint.mlmodelc/**",
        "vocab.json",
        "config.json",
      ]
    case .omnilingual:
      return [
        "omnilingual-ctc-300m-int8.mlmodelc/**",
        "omnilingual-ctc-300m-int8.mlpackage/**",
        "tokenizer.model",
        "config.json",
      ]
    case .qwen3Small:
      return [
        "vocab.json",
        "merges.txt",
        "tokenizer_config.json",
      ]
    }
  }

  private static func regularFileExists(at url: URL) -> Bool {
    var isDirectory = ObjCBool(false)
    return FileManager.default.fileExists(atPath: url.path, isDirectory: &isDirectory)
      && !isDirectory.boolValue
  }

  private static func compiledCoreMLModelReady(at directory: URL) -> Bool {
    var isDirectory = ObjCBool(false)
    guard FileManager.default.fileExists(atPath: directory.path, isDirectory: &isDirectory),
      isDirectory.boolValue
    else {
      return false
    }

    return regularFileExists(at: directory.appendingPathComponent("model.mil"))
      && directoryContainsRegularFile(at: directory.appendingPathComponent("weights"))
  }

  static func community1CacheDirectoryPath() -> String {
    (try? HuggingFaceDownloader.getCacheDirectory(for: community1DiarizationRepo).path) ?? ""
  }

  private static func community1FilesReady() -> Bool {
    guard
      let directory = try? HuggingFaceDownloader.getCacheDirectory(
        for: community1DiarizationRepo
      )
    else {
      return false
    }

    return regularFileExists(at: directory.appendingPathComponent("config.json"))
      && regularFileExists(at: directory.appendingPathComponent("plda.safetensors"))
      && compiledCoreMLModelReady(at: directory.appendingPathComponent("segmentation.mlmodelc"))
      && compiledCoreMLModelReady(at: directory.appendingPathComponent("embedding.mlmodelc"))
  }

  private static func sileroVadFilesReady() -> Bool {
    guard
      let directory = try? HuggingFaceDownloader.getCacheDirectory(
        for: sileroVadRepo
      )
    else {
      return false
    }

    return regularFileExists(at: directory.appendingPathComponent("config.json"))
      && regularFileExists(at: directory.appendingPathComponent("model.safetensors"))
  }

  private static func directoryContainsFile(withExtension pathExtension: String, in directory: URL)
    -> Bool
  {
    guard
      let contents = try? FileManager.default.contentsOfDirectory(
        at: directory,
        includingPropertiesForKeys: [.isRegularFileKey]
      )
    else {
      return false
    }

    return contents.contains { candidate in
      guard
        candidate.pathExtension == pathExtension,
        let values = try? candidate.resourceValues(forKeys: [.isRegularFileKey])
      else {
        return false
      }

      return values.isRegularFile == true
    }
  }

  private static func directoryContainsRegularFile(at directory: URL) -> Bool {
    guard
      let enumerator = FileManager.default.enumerator(
        at: directory,
        includingPropertiesForKeys: [.isRegularFileKey],
        options: [.skipsHiddenFiles]
      )
    else {
      return false
    }

    for case let candidate as URL in enumerator {
      guard let values = try? candidate.resourceValues(forKeys: [.isRegularFileKey]) else {
        continue
      }

      if values.isRegularFile == true {
        return true
      }
    }

    return false
  }
}

private struct LiveTranscriptChunk {
  let text: String
  let isFinal: Bool
}

private final class Qwen3LiveSession {
  private let model: LoadedSpeechModel
  private let vadProcessor: StreamingVADProcessor
  private let sampleRate = qwen3LiveSampleRate
  private let preRollSamples: Int
  private let postRollSamples: Int
  private let minAudioSamples: Int
  private let maxUtteranceSamples: Int
  private let forceSplitSearchSamples: Int
  private let forceSplitWindowSamples: Int
  private let idleRetentionSamples: Int

  private var audioBuffer: [Float] = []
  private var bufferStartSample = 0
  private var totalSamplesReceived = 0
  private var activeSpeechStartSample: Int?
  private var lastEmittedEndSample = 0

  init(model: LoadedSpeechModel, vad: SileroVADModel) {
    self.model = model
    let vadConfig = VADConfig(
      onset: VADConfig.sileroDefault.onset,
      offset: VADConfig.sileroDefault.offset,
      minSpeechDuration: qwen3LiveMinSpeechSeconds,
      minSilenceDuration: qwen3LiveMinSilenceSeconds,
      windowDuration: VADConfig.sileroDefault.windowDuration,
      stepRatio: VADConfig.sileroDefault.stepRatio
    )
    self.vadProcessor = StreamingVADProcessor(model: vad, config: vadConfig)
    self.preRollSamples = Int((Double(sampleRate) * qwen3LivePreRollSeconds).rounded())
    self.postRollSamples = Int((Double(sampleRate) * qwen3LivePostRollSeconds).rounded())
    self.minAudioSamples = sampleRate / 10
    self.maxUtteranceSamples = Int((Double(sampleRate) * qwen3LiveMaxUtteranceSeconds).rounded())
    self.forceSplitSearchSamples = Int(
      (Double(sampleRate) * qwen3LiveForceSplitSearchSeconds).rounded()
    )
    self.forceSplitWindowSamples = max(
      1,
      Int((Double(sampleRate) * qwen3LiveForceSplitWindowSeconds).rounded())
    )
    self.idleRetentionSamples = Int((Double(sampleRate) * qwen3LiveIdleRetentionSeconds).rounded())
  }

  func pushAudio(_ samples: [Float]) throws -> [LiveTranscriptChunk] {
    guard !samples.isEmpty else {
      return []
    }

    audioBuffer.append(contentsOf: samples)
    totalSamplesReceived += samples.count

    let events = vadProcessor.process(samples: samples)
    var partials: [LiveTranscriptChunk] = []
    try handleEvents(events, partials: &partials)

    while let speechStart = activeSpeechStartSample,
      totalSamplesReceived - speechStart >= maxUtteranceSamples
    {
      let cutSample = bestForceSplitSample(speechStart: speechStart)
      if let chunk = try transcribeRange(startSample: speechStart, endSample: cutSample) {
        partials.append(chunk)
      }
      lastEmittedEndSample = max(lastEmittedEndSample, cutSample)
      activeSpeechStartSample = cutSample
    }

    trimBuffer()
    return partials
  }

  func finalize() throws -> [LiveTranscriptChunk] {
    var partials: [LiveTranscriptChunk] = []
    let events = vadProcessor.flush()
    try handleEvents(events, partials: &partials)

    if let speechStart = activeSpeechStartSample {
      try emitSegment(startSample: speechStart, endSample: totalSamplesReceived, partials: &partials)
      activeSpeechStartSample = nil
    }

    audioBuffer.removeAll(keepingCapacity: false)
    bufferStartSample = totalSamplesReceived
    lastEmittedEndSample = totalSamplesReceived
    return partials
  }

  private func handleEvents(_ events: [VADEvent], partials: inout [LiveTranscriptChunk]) throws {
    for event in events {
      switch event {
      case .speechStarted(let time):
        if activeSpeechStartSample == nil {
          let rawStart = sampleIndex(forSeconds: time)
          activeSpeechStartSample = max(
            lastEmittedEndSample,
            max(bufferStartSample, rawStart - preRollSamples)
          )
        }
      case .speechEnded(let segment):
        let rawStart = sampleIndex(forSeconds: segment.startTime)
        let rawEnd = sampleIndex(forSeconds: segment.endTime)
        let startSample =
          activeSpeechStartSample
          ?? max(lastEmittedEndSample, max(bufferStartSample, rawStart - preRollSamples))
        let endSample = min(totalSamplesReceived, max(startSample, rawEnd + postRollSamples))
        try emitSegment(startSample: startSample, endSample: endSample, partials: &partials)
        activeSpeechStartSample = nil
      }
    }
  }

  private func emitSegment(
    startSample: Int,
    endSample: Int,
    partials: inout [LiveTranscriptChunk]
  ) throws {
    var cursor = max(startSample, lastEmittedEndSample)
    let limit = min(endSample, totalSamplesReceived)

    while limit - cursor > maxUtteranceSamples {
      let cutSample = bestForceSplitSample(speechStart: cursor, upperBound: limit)
      if let chunk = try transcribeRange(startSample: cursor, endSample: cutSample) {
        partials.append(chunk)
      }
      lastEmittedEndSample = max(lastEmittedEndSample, cutSample)
      cursor = cutSample
    }

    if let chunk = try transcribeRange(startSample: cursor, endSample: limit) {
      partials.append(chunk)
    }
    lastEmittedEndSample = max(lastEmittedEndSample, limit)
  }

  private func bestForceSplitSample(speechStart: Int, upperBound: Int? = nil) -> Int {
    let targetEnd = min(upperBound ?? totalSamplesReceived, speechStart + maxUtteranceSamples)
    let searchStart = max(speechStart + sampleRate, targetEnd - forceSplitSearchSamples)
    let localSearchStart = max(0, searchStart - bufferStartSample)
    let localSearchEnd = min(audioBuffer.count, targetEnd - bufferStartSample)

    guard localSearchEnd - localSearchStart > forceSplitWindowSamples else {
      return targetEnd
    }

    var windowSum = 0.0
    for index in localSearchStart..<(localSearchStart + forceSplitWindowSamples) {
      let value = Double(audioBuffer[index])
      windowSum += value * value
    }

    var bestSum = windowSum
    var bestLocalStart = localSearchStart

    for index in (localSearchStart + forceSplitWindowSamples)..<localSearchEnd {
      let addValue = Double(audioBuffer[index])
      let removeValue = Double(audioBuffer[index - forceSplitWindowSamples])
      windowSum += addValue * addValue - removeValue * removeValue
      let candidateStart = index - forceSplitWindowSamples + 1
      if windowSum < bestSum {
        bestSum = windowSum
        bestLocalStart = candidateStart
      }
    }

    return max(
      speechStart + sampleRate,
      bufferStartSample + bestLocalStart + forceSplitWindowSamples / 2
    )
  }

  private func transcribeRange(startSample: Int, endSample: Int) throws -> LiveTranscriptChunk? {
    let clampedStart = max(startSample, bufferStartSample)
    let clampedEnd = min(endSample, totalSamplesReceived)
    guard clampedEnd - clampedStart >= minAudioSamples else {
      return nil
    }

    let localStart = clampedStart - bufferStartSample
    let localEnd = clampedEnd - bufferStartSample
    let slice = Array(audioBuffer[localStart..<localEnd])

    let text = try autoreleasepool {
      try model.transcribe(audio: slice, sampleRate: sampleRate, language: nil)
    }
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else {
      return nil
    }
    return LiveTranscriptChunk(text: trimmed, isFinal: true)
  }

  private func trimBuffer() {
    let keepFrom: Int
    if let speechStart = activeSpeechStartSample {
      keepFrom = speechStart
    } else {
      keepFrom = max(lastEmittedEndSample, totalSamplesReceived - idleRetentionSamples)
    }

    let dropCount = min(audioBuffer.count, max(0, keepFrom - bufferStartSample))
    if dropCount > 0 {
      audioBuffer.removeFirst(dropCount)
      bufferStartSample += dropCount
    }
  }

  private func sampleIndex(forSeconds seconds: Float) -> Int {
    max(0, Int((Double(seconds) * Double(sampleRate)).rounded()))
  }
}

private enum LiveSession {
  case parakeet(StreamingSession)
  case qwen3(Qwen3LiveSession)

  func pushAudio(_ samples: [Float]) throws -> [LiveTranscriptChunk] {
    switch self {
    case .parakeet(let session):
      return try session.pushAudio(samples).map {
        LiveTranscriptChunk(text: $0.text, isFinal: $0.isFinal)
      }
    case .qwen3(let session):
      return try session.pushAudio(samples)
    }
  }

  func finalize() throws -> [LiveTranscriptChunk] {
    switch self {
    case .parakeet(let session):
      return try session.finalize().map {
        LiveTranscriptChunk(text: $0.text, isFinal: $0.isFinal)
      }
    case .qwen3(let session):
      return try session.finalize()
    }
  }
}

private enum LoadedSpeechModel {
  case streaming(ParakeetStreamingASRModel)
  case parakeetBatch(ParakeetASRModel, Community1DiarizationPipeline)
  case omnilingual(OmnilingualASRModel)
  case qwen3(Qwen3ASRModel, SileroVADModel)

  func createLiveSession() throws -> LiveSession {
    switch self {
    case .streaming(let model):
      return .parakeet(try model.createSession())
    case .qwen3(_, let vad):
      return .qwen3(Qwen3LiveSession(model: self, vad: vad.makeIndependentStream()))
    case .parakeetBatch, .omnilingual:
      throw SoniqoBridgeError.message(
        "The selected Soniqo model does not support realtime transcription.")
    }
  }

  func asDiarizationPipeline() throws -> Community1DiarizationPipeline {
    guard case .parakeetBatch(_, let pipeline) = self else {
      throw SoniqoBridgeError.message(
        "The selected Soniqo model does not support speaker diarization.")
    }

    return pipeline
  }

  func transcribe(audio: [Float], sampleRate: Int, language: String?) throws -> String {
    let normalizedLanguage = language?.trimmingCharacters(in: .whitespacesAndNewlines)
    let languageHint = (normalizedLanguage?.isEmpty == false) ? normalizedLanguage : nil

    switch self {
    case .streaming(let model):
      return try model.transcribeAudio(audio, sampleRate: sampleRate)
    case .parakeetBatch(let model, _):
      return try model.transcribeAudio(audio, sampleRate: sampleRate, language: languageHint)
    case .omnilingual(let model):
      return try model.transcribeAudio(audio, sampleRate: sampleRate)
    case .qwen3(let model, _):
      let qwen3Language = normalizeQwen3Language(languageHint)
      let options = Qwen3DecodingOptions(
        maxTokens: qwen3BatchMaxTokensPerChunk,
        language: qwen3Language,
        noRepeatNgramSize: qwen3BatchNoRepeatNgramSize
      )
      return model.transcribe(audio: audio, sampleRate: sampleRate, options: options)
    }
  }
}

private enum TranscriptSource: String, Codable, CaseIterable {
  case microphone
  case system
}

private struct ModelDownloadPayload: Codable {
  var status: String
  var currentFile: String?
  var progressPercent: Int?
  var localPath: String
  var error: String?
}

private struct StatusPayload: Codable {
  var running: Bool
  var sessionToken: String?
  var error: String?
}

private struct ModelLoad {
  let generation: UInt64
  let task: Task<LoadedSpeechModel, Error>
}

private func encodeJSON<T: Encodable>(_ value: T) -> String {
  guard let data = try? JSONEncoder().encode(value),
    let string = String(data: data, encoding: .utf8)
  else {
    return "{}"
  }

  return string
}

private func encodeJSONObject(_ value: Any) -> String {
  guard JSONSerialization.isValidJSONObject(value),
    let data = try? JSONSerialization.data(withJSONObject: value),
    let string = String(data: data, encoding: .utf8)
  else {
    return "{}"
  }

  return string
}

private func encodeFileTranscriptionJSON(
  text: String,
  durationSeconds: Double,
  error: String? = nil
) -> String {
  var payload: [String: Any] = [
    "text": text,
    "durationSeconds": durationSeconds,
  ]
  if let error {
    payload["error"] = error
  } else {
    payload["error"] = NSNull()
  }
  return encodeJSONObject(payload)
}

private func encodeLiveAppendJSON(
  partials: [LiveTranscriptChunk],
  source: String,
  error: String? = nil
) -> String {
  var payload: [String: Any] = [
    "partials": partials.map { partial in
      [
        "source": source,
        "text": partial.text,
        "isFinal": partial.isFinal,
      ] as [String: Any]
    }
  ]
  if let error {
    payload["error"] = error
  } else {
    payload["error"] = NSNull()
  }
  return encodeJSONObject(payload)
}

private func encodeDiarizationJSON(_ result: DiarizationResult?, error: String? = nil) -> String {
  var payload: [String: Any] = [
    "segments": result?.segments.map { segment in
      [
        "startSeconds": Double(segment.startTime),
        "endSeconds": Double(segment.endTime),
        "speakerIndex": segment.speakerId,
      ] as [String: Any]
    } ?? [],
    "numSpeakers": result?.numSpeakers ?? 0,
  ]
  if let error {
    payload["error"] = error
  } else {
    payload["error"] = NSNull()
  }
  return encodeJSONObject(payload)
}

private func waitForValue<T>(_ operation: @escaping () async -> T) -> T {
  let semaphore = DispatchSemaphore(value: 0)
  var result: T!

  Task {
    result = await operation()
    semaphore.signal()
  }

  semaphore.wait()
  return result
}

private func decodeFloatSamples(from data: Data) throws -> [Float] {
  let stride = MemoryLayout<Float>.size
  guard data.count.isMultiple(of: stride) else {
    throw SoniqoBridgeError.message("Invalid audio chunk received by Soniqo.")
  }

  let count = data.count / stride
  var samples = [Float]()
  samples.reserveCapacity(count)

  data.withUnsafeBytes { bytes in
    for index in 0..<count {
      let bits = bytes.loadUnaligned(fromByteOffset: index * stride, as: UInt32.self)
      samples.append(Float(bitPattern: UInt32(littleEndian: bits)))
    }
  }

  return samples
}

private actor SoniqoBridge {
  static let shared = SoniqoBridge()

  private static let modelIdleEvictionDelayNanoseconds: UInt64 = 60 * 1_000_000_000
  private static let maxModelResetWaiters = 16

  private var loadedModels: [SpeechModelKind: LoadedSpeechModel] = [:]
  private var modelTasks: [SpeechModelKind: ModelLoad] = [:]
  private var modelEvictionTasks: [SpeechModelKind: Task<Void, Never>] = [:]
  private var modelEvictionGenerations: [SpeechModelKind: UInt64] = [:]
  private var resettingModels: Set<SpeechModelKind> = []
  private var modelResetWaiters: [SpeechModelKind: [CheckedContinuation<Void, Never>]] = [:]
  private var nextModelLoadGeneration: UInt64 = 0
  private var nextModelEvictionGeneration: UInt64 = 0
  private var downloadStates: [SpeechModelKind: ModelDownloadPayload] = [:]
  private var downloadSourceSetting: String = Qwen3DownloadSource.defaultSetting
  private var activeStreamingSessions: [TranscriptSource: LiveSession] = [:]
  private var activeStreamingModel: SpeechModelKind?
  private var pendingStreamingModel: SpeechModelKind?
  private var liveSessionIdentity = LiveSessionIdentity()

  func setDownloadSource(_ source: String) -> Bool {
    let trimmed = source.trimmingCharacters(in: .whitespacesAndNewlines)
    downloadSourceSetting = trimmed.isEmpty ? Qwen3DownloadSource.defaultSetting : trimmed
    return true
  }

  func currentDownloadSource() -> String {
    downloadSourceSetting
  }

  func cacheDirectory(modelId: String) -> String {
    guard let kind = SpeechModelKind.resolve(modelId) else {
      return ""
    }

    refreshReadyState(for: kind)
    return kind.cacheDirectoryPath()
  }

  func diarizationCacheDirectory() -> String {
    SpeechModelKind.community1CacheDirectoryPath()
  }

  func modelDownloadStateJSON(modelId: String) -> String {
    guard let kind = SpeechModelKind.resolve(modelId) else {
      return encodeJSON(
        ModelDownloadPayload(
          status: "error",
          currentFile: nil,
          progressPercent: nil,
          localPath: "",
          error: "Unsupported Soniqo model."
        )
      )
    }

    refreshReadyState(for: kind)
    return encodeJSON(downloadState(for: kind))
  }

  func startModelDownload(modelId: String) -> Bool {
    guard let kind = SpeechModelKind.resolve(modelId) else {
      return false
    }
    guard !resettingModels.contains(kind) else {
      return false
    }

    refreshReadyState(for: kind)
    if kind.filesReady(), modelTasks[kind] == nil {
      var state = downloadState(for: kind)
      state.status = "ready"
      state.currentFile = nil
      state.error = nil
      downloadStates[kind] = state
      return true
    }

    if modelTasks[kind] != nil {
      var state = downloadState(for: kind)
      state.status = "downloading"
      downloadStates[kind] = state
      return true
    }

    var state = downloadState(for: kind)
    state.status = "downloading"
    state.currentFile = "Preparing \(kind.label)..."
    state.progressPercent = nil
    state.error = nil
    downloadStates[kind] = state

    nextModelLoadGeneration &+= 1
    let generation = nextModelLoadGeneration
    let configuredDownloadSource = downloadSourceSetting
    let task = Task.detached(priority: .utility) {
      try await kind.downloadAssets(downloadSource: configuredDownloadSource) { fraction, status in
        Task {
          await SoniqoBridge.shared.updateDownloadProgress(
            kind: kind,
            generation: generation,
            fraction: fraction,
            status: status
          )
        }
      }
      // Files are enough for the settings download to succeed. Loading
      // warms CoreML; a compile failure must not look like a download miss.
      return try await kind.load { fraction, status in
        Task {
          await SoniqoBridge.shared.updateDownloadProgress(
            kind: kind,
            generation: generation,
            fraction: max(fraction, 0.99),
            status: status
          )
        }
      }
    }

    let load = ModelLoad(generation: generation, task: task)

    modelTasks[kind] = load

    Task.detached {
      do {
        let model = try await task.value
        await SoniqoBridge.shared.finishModelLoad(
          kind: kind,
          generation: load.generation,
          model: model
        )
      } catch {
        await SoniqoBridge.shared.finishModelLoad(
          kind: kind,
          generation: load.generation,
          error: error
        )
      }
    }

    return true
  }

  func resetModel(modelId: String) async -> Bool {
    guard let kind = SpeechModelKind.resolve(modelId) else {
      return false
    }

    if resettingModels.contains(kind) {
      guard (modelResetWaiters[kind]?.count ?? 0) < Self.maxModelResetWaiters else {
        return false
      }
      await withCheckedContinuation { continuation in
        modelResetWaiters[kind, default: []].append(continuation)
      }
      return true
    }
    resettingModels.insert(kind)
    if activeStreamingModel == kind || pendingStreamingModel == kind {
      liveSessionIdentity.invalidate()
      activeStreamingSessions = [:]
      activeStreamingModel = nil
      pendingStreamingModel = nil
    }
    cancelModelEviction(for: kind)
    let load = modelTasks.removeValue(forKey: kind)
    load?.task.cancel()
    loadedModels[kind] = nil

    if let load {
      _ = try? await load.task.value
    }

    loadedModels[kind] = nil
    modelTasks[kind] = nil
    resettingModels.remove(kind)
    refreshReadyState(for: kind)

    var state = downloadState(for: kind)
    if state.status != "ready" {
      state.status = "idle"
    }
    state.currentFile = nil
    state.progressPercent = nil
    state.error = nil
    downloadStates[kind] = state

    let waiters = modelResetWaiters.removeValue(forKey: kind) ?? []
    for waiter in waiters {
      waiter.resume()
    }
    return true
  }

  func startLiveJSON(modelId: String) async -> String {
    let request = liveSessionIdentity.beginStart()

    let previousKind = activeStreamingModel
    activeStreamingSessions = [:]
    activeStreamingModel = nil
    pendingStreamingModel = nil
    if let previousKind {
      markModelIdle(previousKind)
    }

    do {
      guard let kind = SpeechModelKind.resolve(modelId) else {
        throw SoniqoBridgeError.message("Unsupported Soniqo model: \(modelId)")
      }
      guard kind.isStreamingCapable else {
        throw SoniqoBridgeError.message("\(kind.label) does not support realtime transcription.")
      }

      pendingStreamingModel = kind
      let model = try await ensureModelLoaded(kind)
      guard liveSessionIdentity.isCurrent(generation: request.generation) else {
        if activeStreamingModel != kind && pendingStreamingModel != kind {
          markModelIdle(kind)
        }
        return encodeJSON(
          StatusPayload(
            running: false,
            sessionToken: nil,
            error: "Soniqo live session start was superseded."
          )
        )
      }

      let sessions: [TranscriptSource: LiveSession] = [
        .microphone: try model.createLiveSession(),
        .system: try model.createLiveSession(),
      ]
      guard
        liveSessionIdentity.activate(
          generation: request.generation,
          token: request.token
        )
      else {
        return encodeJSON(
          StatusPayload(
            running: false,
            sessionToken: nil,
            error: "Soniqo live session start was superseded."
          )
        )
      }

      activeStreamingSessions = sessions
      activeStreamingModel = kind
      pendingStreamingModel = nil
      cancelModelEviction(for: kind)
      return encodeJSON(StatusPayload(running: true, sessionToken: request.token, error: nil))
    } catch {
      guard liveSessionIdentity.isCurrent(generation: request.generation) else {
        return encodeJSON(
          StatusPayload(
            running: false,
            sessionToken: nil,
            error: "Soniqo live session start was superseded."
          )
        )
      }

      let kind = pendingStreamingModel
      activeStreamingSessions = [:]
      activeStreamingModel = nil
      pendingStreamingModel = nil
      if let kind {
        markModelIdle(kind)
      }
      let cached = kind.map { $0.filesReady() } ?? false
      return encodeJSON(
        StatusPayload(
          running: false,
          sessionToken: nil,
          error: "\(error.localizedDescription) (model_cached=\(cached))"
        )
      )
    }
  }

  func stopLiveJSON(sessionToken: String) -> String {
    guard liveSessionIdentity.deactivate(token: sessionToken) else {
      return encodeJSON(
        StatusPayload(
          running: liveSessionIdentity.isActive,
          sessionToken: nil,
          error: "Soniqo live session is no longer active."
        )
      )
    }

    let kind = activeStreamingModel
    activeStreamingSessions = [:]
    activeStreamingModel = nil
    if let kind {
      markModelIdle(kind)
    }
    return encodeJSON(StatusPayload(running: false, sessionToken: nil, error: nil))
  }

  func appendLiveJSON(sessionToken: String, source: String, samplesData: Data) -> String {
    do {
      guard liveSessionIdentity.matches(token: sessionToken) else {
        throw SoniqoBridgeError.message("Soniqo live session is no longer active.")
      }
      guard let transcriptSource = TranscriptSource(rawValue: source) else {
        throw SoniqoBridgeError.message("Unsupported Soniqo transcript source: \(source)")
      }
      guard let session = activeStreamingSessions[transcriptSource] else {
        throw SoniqoBridgeError.message("No active Soniqo transcription session.")
      }

      let samples = try decodeFloatSamples(from: samplesData)
      let partials = try session.pushAudio(samples)
      return encodeLiveAppendJSON(partials: partials, source: transcriptSource.rawValue)
    } catch {
      return encodeLiveAppendJSON(
        partials: [],
        source: source,
        error: error.localizedDescription
      )
    }
  }

  func finalizeLiveJSON(sessionToken: String, source: String) -> String {
    do {
      guard liveSessionIdentity.matches(token: sessionToken) else {
        throw SoniqoBridgeError.message("Soniqo live session is no longer active.")
      }
      guard let transcriptSource = TranscriptSource(rawValue: source) else {
        throw SoniqoBridgeError.message("Unsupported Soniqo transcript source: \(source)")
      }
      guard let session = activeStreamingSessions[transcriptSource] else {
        throw SoniqoBridgeError.message("No active Soniqo transcription session.")
      }

      let partials = try session.finalize()
      return encodeLiveAppendJSON(partials: partials, source: transcriptSource.rawValue)
    } catch {
      return encodeLiveAppendJSON(
        partials: [],
        source: source,
        error: error.localizedDescription
      )
    }
  }

  func diarizeAudioJSON(modelId: String, samplesData: Data, exactSpeakers: String) async -> String {
    do {
      guard let kind = SpeechModelKind.resolve(modelId) else {
        throw SoniqoBridgeError.message("Unsupported Soniqo model: \(modelId)")
      }
      guard let speakerCount = Int(exactSpeakers), speakerCount >= 2 else {
        throw SoniqoBridgeError.message("Soniqo diarization requires at least two speakers.")
      }

      let samples = try decodeFloatSamples(from: samplesData)
      let pipeline = try await ensureModelLoaded(kind).asDiarizationPipeline()
      defer { markModelIdle(kind) }
      let result = try pipeline.diarize(
        audio: samples,
        sampleRate: soniqoFileTranscriptionSampleRate,
        speakerBounds: Community1SpeakerBounds(exact: speakerCount)
      )
      return encodeDiarizationJSON(result)
    } catch {
      return encodeDiarizationJSON(nil, error: error.localizedDescription)
    }
  }

  func transcribeAudioFileJSON(modelId: String, audioPath: String, language: String) async -> String
  {
    do {
      guard let kind = SpeechModelKind.resolve(modelId) else {
        throw SoniqoBridgeError.message("Unsupported Soniqo model: \(modelId)")
      }

      let trimmedLanguage = language.trimmingCharacters(in: .whitespacesAndNewlines)
      let url = URL(fileURLWithPath: audioPath)
      let audio = try AudioFileLoader.load(
        url: url,
        targetSampleRate: soniqoFileTranscriptionSampleRate
      )
      let model = try await ensureModelLoaded(kind)
      defer { markModelIdle(kind) }
      let text = try transcribeFileAudio(
        model: model,
        kind: kind,
        audio: audio,
        sampleRate: soniqoFileTranscriptionSampleRate,
        language: trimmedLanguage.isEmpty ? nil : trimmedLanguage
      )

      return encodeFileTranscriptionJSON(
        text: text,
        durationSeconds: Double(audio.count) / Double(soniqoFileTranscriptionSampleRate)
      )
    } catch {
      return encodeFileTranscriptionJSON(
        text: "",
        durationSeconds: 0,
        error: error.localizedDescription
      )
    }
  }

  private func transcribeFileAudio(
    model: LoadedSpeechModel,
    kind: SpeechModelKind,
    audio: [Float],
    sampleRate: Int,
    language: String?
  ) throws -> String {
    guard !audio.isEmpty else {
      return ""
    }

    guard let chunkSeconds = kind.fileTranscriptionChunkSeconds else {
      return try transcribeFileAudioChunk(
        model: model,
        kind: kind,
        audio: audio,
        sampleRate: sampleRate,
        language: language
      )
    }

    let ranges: [Range<Int>]
    if kind.usesLowEnergyChunking {
      ranges = lowEnergyFileTranscriptionChunkRanges(
        audio: audio,
        sampleRate: sampleRate,
        preferredChunkSeconds: chunkSeconds,
        searchExpandSeconds: qwen3BatchChunkSearchExpandSeconds,
        energyWindowSeconds: qwen3BatchChunkEnergyWindowSeconds
      )
    } else {
      let chunkSampleCount = max(sampleRate, Int((Double(sampleRate) * chunkSeconds).rounded(.up)))
      let minimumTrailingSamples =
        kind.minimumFileTranscriptionChunkSeconds.map {
          max(sampleRate, Int((Double(sampleRate) * $0).rounded(.up)))
        } ?? 0
      let maximumChunkSamples =
        kind.maximumFileTranscriptionChunkSeconds.map {
          max(chunkSampleCount, Int((Double(sampleRate) * $0).rounded(.up)))
        } ?? chunkSampleCount
      ranges = fileTranscriptionChunkRanges(
        sampleCount: audio.count,
        preferredChunkSamples: chunkSampleCount,
        minimumTrailingSamples: minimumTrailingSamples,
        maximumChunkSamples: maximumChunkSamples
      )
    }

    guard ranges.count > 1 else {
      return try transcribeFileAudioChunk(
        model: model,
        kind: kind,
        audio: audio,
        sampleRate: sampleRate,
        language: language
      )
    }

    var chunks: [String] = []

    for range in ranges {
      let text = try autoreleasepool {
        try transcribeFileAudioChunk(
          model: model,
          kind: kind,
          audio: Array(audio[range]),
          sampleRate: sampleRate,
          language: language
        )
      }
      let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
      if !trimmed.isEmpty {
        chunks.append(trimmed)
      }
    }

    return joinTranscriptChunks(chunks, kind: kind, language: language)
  }

  private func joinTranscriptChunks(
    _ chunks: [String],
    kind: SpeechModelKind,
    language: String?
  ) -> String {
    guard kind == .qwen3Small else {
      return chunks.joined(separator: " ")
    }

    let cjkLanguage = normalizeQwen3Language(language).map { qwen3NoSpaceLanguages.contains($0) }
      ?? false
    guard cjkLanguage else {
      return chunks.joined(separator: " ")
    }

    var combined = ""
    for chunk in chunks {
      if !combined.isEmpty,
        let prevScalar = combined.unicodeScalars.last,
        let nextScalar = chunk.unicodeScalars.first,
        isLatinOrDigit(prevScalar) && isLatinOrDigit(nextScalar)
      {
        combined.append(" ")
      }
      combined.append(chunk)
    }
    return combined
  }

  private func lowEnergyFileTranscriptionChunkRanges(
    audio: [Float],
    sampleRate: Int,
    preferredChunkSeconds: Double,
    searchExpandSeconds: Double,
    energyWindowSeconds: Double
  ) -> [Range<Int>] {
    let totalSamples = audio.count
    let preferredChunkSamples = max(sampleRate, Int((Double(sampleRate) * preferredChunkSeconds).rounded()))
    guard totalSamples > preferredChunkSamples else {
      return [0..<totalSamples]
    }

    let searchSamples = max(0, Int((Double(sampleRate) * searchExpandSeconds).rounded()))
    let windowSamples = max(1, Int((Double(sampleRate) * energyWindowSeconds).rounded()))
    var ranges: [Range<Int>] = []
    var start = 0

    while start < totalSamples {
      let targetEnd = start + preferredChunkSamples
      if targetEnd + searchSamples >= totalSamples {
        ranges.append(start..<totalSamples)
        break
      }

      let searchStart = max(start + sampleRate, targetEnd - searchSamples)
      let searchEnd = min(totalSamples, targetEnd + searchSamples)
      let cut: Int

      if searchEnd - searchStart > windowSamples {
        var windowSum = 0.0
        for i in searchStart..<(searchStart + windowSamples) {
          let v = Double(audio[i])
          windowSum += v * v
        }
        var bestSum = windowSum
        var bestStart = searchStart

        for i in (searchStart + windowSamples)..<searchEnd {
          let addV = Double(audio[i])
          let remV = Double(audio[i - windowSamples])
          windowSum += addV * addV - remV * remV
          let candidateStart = i - windowSamples + 1
          if windowSum < bestSum {
            bestSum = windowSum
            bestStart = candidateStart
          }
        }
        cut = max(start + sampleRate, bestStart + windowSamples / 2)
      } else {
        cut = min(totalSamples, targetEnd)
      }

      ranges.append(start..<cut)
      start = cut
    }

    return ranges
  }

  private func transcribeFileAudioChunk(
    model: LoadedSpeechModel,
    kind: SpeechModelKind,
    audio: [Float],
    sampleRate: Int,
    language: String?
  ) throws -> String {
    let normalizedAudio = normalizedFileTranscriptionAudio(
      kind: kind,
      audio: audio,
      sampleRate: sampleRate
    )
    return try model.transcribe(audio: normalizedAudio, sampleRate: sampleRate, language: language)
  }

  private func normalizedFileTranscriptionAudio(
    kind: SpeechModelKind,
    audio: [Float],
    sampleRate: Int
  ) -> [Float] {
    guard kind == .parakeetBatch else {
      return audio
    }

    let minimumSamples = max(
      sampleRate,
      Int((Double(sampleRate) * parakeetBatchMinimumChunkSeconds).rounded(.up))
    )
    guard audio.count < minimumSamples else {
      return audio
    }

    var padded = audio
    padded.append(contentsOf: repeatElement(Float.zero, count: minimumSamples - audio.count))
    return padded
  }

  private func fileTranscriptionChunkRanges(
    sampleCount: Int,
    preferredChunkSamples: Int,
    minimumTrailingSamples: Int,
    maximumChunkSamples: Int
  ) -> [Range<Int>] {
    guard sampleCount > preferredChunkSamples else {
      return [0..<sampleCount]
    }

    var ranges: [Range<Int>] = []
    var start = 0

    while start < sampleCount {
      let end = min(sampleCount, start + preferredChunkSamples)
      ranges.append(start..<end)
      start = end
    }

    guard minimumTrailingSamples > 0, ranges.count >= 2, let trailingRange = ranges.last else {
      return ranges
    }

    let trailingSamples = trailingRange.upperBound - trailingRange.lowerBound
    guard trailingSamples < minimumTrailingSamples else {
      return ranges
    }

    let previousIndex = ranges.count - 2
    let previousRange = ranges[previousIndex]
    let mergedSamples = trailingRange.upperBound - previousRange.lowerBound
    guard mergedSamples <= maximumChunkSamples else {
      return ranges
    }

    ranges.removeLast()
    ranges[previousIndex] = previousRange.lowerBound..<trailingRange.upperBound
    return ranges
  }

  private func ensureModelLoaded(_ kind: SpeechModelKind) async throws -> LoadedSpeechModel {
    guard !resettingModels.contains(kind) else {
      throw SoniqoBridgeError.message("\(kind.label) is being reset.")
    }

    refreshReadyState(for: kind)
    cancelModelEviction(for: kind)

    if let model = loadedModels[kind] {
      return model
    }

    let load: ModelLoad
    if let existing = modelTasks[kind] {
      load = existing
    } else {
      nextModelLoadGeneration &+= 1
      load = ModelLoad(
        generation: nextModelLoadGeneration,
        task: Task.detached(priority: .userInitiated) {
          try await kind.load(progressHandler: nil)
        }
      )
      modelTasks[kind] = load
    }

    do {
      let loaded = try await load.task.value

      if modelTasks[kind]?.generation == load.generation {
        modelTasks[kind] = nil
        cacheLoadedModel(loaded, kind: kind)
        refreshReadyState(for: kind)
        return loaded
      }

      if let cached = loadedModels[kind], !resettingModels.contains(kind) {
        return cached
      }

      throw SoniqoBridgeError.message("Loading \(kind.label) was cancelled.")
    } catch {
      if modelTasks[kind]?.generation == load.generation {
        modelTasks[kind] = nil
      }
      throw error
    }
  }

  private func updateDownloadProgress(
    kind: SpeechModelKind,
    generation: UInt64,
    fraction: Double,
    status: String
  ) {
    guard modelTasks[kind]?.generation == generation, !resettingModels.contains(kind) else {
      return
    }

    var state = downloadState(for: kind)
    state.status = "downloading"
    state.localPath = kind.cacheDirectoryPath()
    state.error = nil

    let percent = Int(max(0.0, min(1.0, fraction)) * 100.0)
    let statusText = status.trimmingCharacters(in: .whitespacesAndNewlines)
    if percent > 0 {
      state.progressPercent = percent
    }
    state.currentFile = statusText.isEmpty ? "Preparing \(kind.label)..." : statusText
    downloadStates[kind] = state
  }

  private func finishModelLoad(
    kind: SpeechModelKind,
    generation: UInt64,
    model: LoadedSpeechModel
  ) {
    guard modelTasks[kind]?.generation == generation, !resettingModels.contains(kind) else {
      return
    }

    modelTasks[kind] = nil
    cacheLoadedModel(model, kind: kind)
    markModelIdle(kind)

    var state = downloadState(for: kind)
    state.localPath = kind.cacheDirectoryPath()
    state.status = "ready"
    state.currentFile = nil
    state.progressPercent = nil
    state.error = nil
    downloadStates[kind] = state
  }

  private func finishModelLoad(kind: SpeechModelKind, generation: UInt64, error: Error) {
    guard modelTasks[kind]?.generation == generation else {
      return
    }

    modelTasks[kind] = nil

    var state = downloadState(for: kind)
    state.localPath = kind.cacheDirectoryPath()
    state.currentFile = nil
    state.progressPercent = nil
    if kind.filesReady() {
      state.status = "ready"
      state.error = nil
    } else {
      state.status = "error"
      state.error = error.localizedDescription
    }
    downloadStates[kind] = state
  }

  private func cacheLoadedModel(_ model: LoadedSpeechModel, kind: SpeechModelKind) {
    loadedModels[kind] = model

    for cachedKind in Array(loadedModels.keys)
    where cachedKind != kind && cachedKind != activeStreamingModel {
      cancelModelEviction(for: cachedKind)
      loadedModels[cachedKind] = nil
    }
  }

  private func markModelIdle(_ kind: SpeechModelKind) {
    guard activeStreamingModel != kind, loadedModels[kind] != nil else {
      return
    }

    for cachedKind in Array(loadedModels.keys)
    where cachedKind != kind && cachedKind != activeStreamingModel {
      cancelModelEviction(for: cachedKind)
      loadedModels[cachedKind] = nil
    }

    cancelModelEviction(for: kind)
    nextModelEvictionGeneration &+= 1
    let generation = nextModelEvictionGeneration
    modelEvictionGenerations[kind] = generation
    modelEvictionTasks[kind] = Task.detached(priority: .utility) {
      do {
        try await Task.sleep(nanoseconds: SoniqoBridge.modelIdleEvictionDelayNanoseconds)
      } catch {
        return
      }
      await SoniqoBridge.shared.evictIdleModel(kind: kind, generation: generation)
    }
  }

  private func cancelModelEviction(for kind: SpeechModelKind) {
    modelEvictionTasks.removeValue(forKey: kind)?.cancel()
    modelEvictionGenerations[kind] = nil
  }

  private func evictIdleModel(kind: SpeechModelKind, generation: UInt64) {
    guard modelEvictionGenerations[kind] == generation, activeStreamingModel != kind else {
      return
    }

    modelEvictionTasks[kind] = nil
    modelEvictionGenerations[kind] = nil
    loadedModels[kind] = nil
  }

  private func refreshReadyState(for kind: SpeechModelKind) {
    var state = downloadState(for: kind)
    state.localPath = kind.cacheDirectoryPath()

    guard modelTasks[kind] == nil else {
      downloadStates[kind] = state
      return
    }

    if kind.filesReady() {
      state.status = "ready"
      state.error = nil
      state.currentFile = nil
      state.progressPercent = nil
    } else if state.status == "ready" {
      state.status = "idle"
      state.currentFile = nil
      state.progressPercent = nil
      state.error = nil
      if activeStreamingModel != kind {
        cancelModelEviction(for: kind)
        loadedModels[kind] = nil
      }
    } else if state.localPath.isEmpty {
      state.status = "idle"
    }

    downloadStates[kind] = state
  }

  private func downloadState(for kind: SpeechModelKind) -> ModelDownloadPayload {
    if let state = downloadStates[kind] {
      return state
    }

    return ModelDownloadPayload(
      status: "idle",
      currentFile: nil,
      progressPercent: nil,
      localPath: kind.cacheDirectoryPath(),
      error: nil
    )
  }
}

@_cdecl("_soniqo_model_cache_dir")
public func _soniqo_model_cache_dir(modelId: SRString) -> SRString {
  SRString(
    waitForValue {
      await SoniqoBridge.shared.cacheDirectory(modelId: modelId.toString())
    })
}

@_cdecl("_soniqo_diarization_cache_dir")
public func _soniqo_diarization_cache_dir() -> SRString {
  SRString(
    waitForValue {
      await SoniqoBridge.shared.diarizationCacheDirectory()
    })
}

@_cdecl("_soniqo_model_download_state")
public func _soniqo_model_download_state(modelId: SRString) -> SRString {
  SRString(
    waitForValue {
      await SoniqoBridge.shared.modelDownloadStateJSON(modelId: modelId.toString())
    })
}

@_cdecl("_soniqo_model_start_download")
public func _soniqo_model_start_download(modelId: SRString) -> Bool {
  waitForValue {
    await SoniqoBridge.shared.startModelDownload(modelId: modelId.toString())
  }
}

@_cdecl("_soniqo_set_download_source")
public func _soniqo_set_download_source(source: SRString) -> Bool {
  waitForValue {
    await SoniqoBridge.shared.setDownloadSource(source.toString())
  }
}

@_cdecl("_soniqo_get_download_source")
public func _soniqo_get_download_source() -> SRString {
  SRString(
    waitForValue {
      await SoniqoBridge.shared.currentDownloadSource()
    })
}

@_cdecl("_soniqo_model_reset")
public func _soniqo_model_reset(modelId: SRString) -> Bool {
  waitForValue {
    await SoniqoBridge.shared.resetModel(modelId: modelId.toString())
  }
}

@_cdecl("_soniqo_transcribe_audio_file")
public func _soniqo_transcribe_audio_file(
  modelId: SRString,
  audioPath: SRString,
  language: SRString
) -> SRString {
  SRString(
    waitForValue {
      await SoniqoBridge.shared.transcribeAudioFileJSON(
        modelId: modelId.toString(),
        audioPath: audioPath.toString(),
        language: language.toString()
      )
    })
}

@_cdecl("_soniqo_diarize_audio")
public func _soniqo_diarize_audio(
  modelId: SRString,
  samples: SRData,
  exactSpeakers: SRString
) -> SRString {
  SRString(
    waitForValue {
      await SoniqoBridge.shared.diarizeAudioJSON(
        modelId: modelId.toString(),
        samplesData: Data(samples.toArray()),
        exactSpeakers: exactSpeakers.toString()
      )
    })
}

@_cdecl("_soniqo_live_start")
public func _soniqo_live_start(modelId: SRString) -> SRString {
  SRString(
    waitForValue {
      await SoniqoBridge.shared.startLiveJSON(modelId: modelId.toString())
    })
}

@_cdecl("_soniqo_live_append")
public func _soniqo_live_append(
  sessionToken: SRString,
  source: SRString,
  samples: SRData
) -> SRString {
  SRString(
    waitForValue {
      await SoniqoBridge.shared.appendLiveJSON(
        sessionToken: sessionToken.toString(),
        source: source.toString(),
        samplesData: Data(samples.toArray())
      )
    })
}

@_cdecl("_soniqo_live_finalize")
public func _soniqo_live_finalize(sessionToken: SRString, source: SRString) -> SRString {
  SRString(
    waitForValue {
      await SoniqoBridge.shared.finalizeLiveJSON(
        sessionToken: sessionToken.toString(),
        source: source.toString()
      )
    })
}

@_cdecl("_soniqo_live_stop")
public func _soniqo_live_stop(sessionToken: SRString) -> SRString {
  SRString(
    waitForValue {
      await SoniqoBridge.shared.stopLiveJSON(sessionToken: sessionToken.toString())
    })
}
