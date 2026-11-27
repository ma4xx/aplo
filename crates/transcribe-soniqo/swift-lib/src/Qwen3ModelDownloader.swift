import CryptoKit
import Darwin
import Foundation

enum Qwen3DownloadErrorPrefix {
  static let network = "Network error: "
  static let timeout = "Download timed out: "
  static let verification = "Verification failed: "
  static let diskWrite = "Disk write failed: "
}

enum Qwen3DownloadError: Error, LocalizedError, Equatable {
  case network(String)
  case timeout(String)
  case verification(String)
  case diskWrite(String)

  var errorDescription: String? {
    switch self {
    case .network(let detail):
      return "\(Qwen3DownloadErrorPrefix.network)\(detail)"
    case .timeout(let detail):
      return "\(Qwen3DownloadErrorPrefix.timeout)\(detail)"
    case .verification(let detail):
      return "\(Qwen3DownloadErrorPrefix.verification)\(detail)"
    case .diskWrite(let detail):
      return "\(Qwen3DownloadErrorPrefix.diskWrite)\(detail)"
    }
  }

  var isLocalDiskFailure: Bool {
    if case .diskWrite = self {
      return true
    }
    return false
  }
}

enum Qwen3DownloadSource: Equatable, Sendable {
  static let defaultSetting = "modelscope"
  static let modelScopeBaseURL = "https://www.modelscope.cn"
  static let huggingFaceBaseURL = "https://huggingface.co"

  case modelScope
  case huggingFace
  case customHuggingFace(baseURL: String)

  var displayName: String {
    switch self {
    case .modelScope:
      return "ModelScope"
    case .huggingFace:
      return "Hugging Face"
    case .customHuggingFace(let baseURL):
      return baseURL
    }
  }

  static func resolveSources(from setting: String?) -> [Qwen3DownloadSource] {
    let trimmed = setting?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    if trimmed.isEmpty {
      return [.modelScope, .huggingFace]
    }

    let lower = trimmed.lowercased()
    if lower == "modelscope" {
      return [.modelScope, .huggingFace]
    }
    if lower == "huggingface" {
      return [.huggingFace, .modelScope]
    }

    if let normalizedBase = normalizeCustomBaseURL(trimmed) {
      let normalizedLower = normalizedBase.lowercased()
      if normalizedLower == huggingFaceBaseURL {
        return [.huggingFace, .modelScope]
      }
      if normalizedLower == modelScopeBaseURL {
        return [.modelScope, .huggingFace]
      }
      return [.customHuggingFace(baseURL: normalizedBase), .modelScope, .huggingFace]
    }

    return [.modelScope, .huggingFace]
  }

  static func normalizeCustomBaseURL(_ raw: String) -> String? {
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty,
      let components = URLComponents(string: trimmed),
      let scheme = components.scheme?.lowercased(),
      scheme == "http" || scheme == "https",
      let host = components.host,
      !host.isEmpty
    else {
      return nil
    }

    var normalized = trimmed
    while normalized.hasSuffix("/") {
      normalized.removeLast()
    }
    return normalized
  }

  func fileURL(repoId: String, filePath: String) -> URL? {
    let encodedRepo = encodePathPreservingSlashes(repoId)
    let encodedFile = encodePathPreservingSlashes(filePath)
    switch self {
    case .modelScope:
      return URL(string: "\(Self.modelScopeBaseURL)/models/\(encodedRepo)/resolve/master/\(encodedFile)")
    case .huggingFace:
      return URL(string: "\(Self.huggingFaceBaseURL)/\(encodedRepo)/resolve/main/\(encodedFile)")
    case .customHuggingFace(let baseURL):
      return URL(string: "\(baseURL)/\(encodedRepo)/resolve/main/\(encodedFile)")
    }
  }

  func modelScopeManifestURL(repoId: String) -> URL? {
    guard case .modelScope = self else {
      return nil
    }
    let encodedRepo = encodePathPreservingSlashes(repoId)
    return URL(string: "\(Self.modelScopeBaseURL)/api/v1/models/\(encodedRepo)/repo/files?Revision=master")
  }

  private func encodePathPreservingSlashes(_ value: String) -> String {
    var allowed = CharacterSet.urlPathAllowed
    allowed.insert("/")
    return value.addingPercentEncoding(withAllowedCharacters: allowed) ?? value
  }
}

struct Qwen3FileSpec: Equatable, Sendable {
  let path: String
  let expectedSize: Int64
  let expectedSha256: String?
}

struct Qwen3RepoSpec: Equatable, Sendable {
  let repoId: String
  let label: String
  let destinationDirectory: URL
  let files: [Qwen3FileSpec]
}

struct Qwen3DownloaderConfig: Sendable {
  let idleTimeoutSeconds: TimeInterval
  let maxRetriesPerFile: Int
  let maxConcurrency: Int
  let retryBaseDelaySeconds: TimeInterval

  static let `default` = Qwen3DownloaderConfig(
    idleTimeoutSeconds: 60,
    maxRetriesPerFile: 3,
    maxConcurrency: 2,
    retryBaseDelaySeconds: 1.0
  )
}

struct ModelScopeRepoFile: Equatable, Sendable {
  let path: String
  let size: Int64
  let sha256: String?
}

enum Qwen3ModelManifests {
  static let qwen3AsrRepoId = "aufklarer/Qwen3-ASR-0.6B-MLX-4bit"
  static let sileroVadRepoId = "aufklarer/Silero-VAD-v6.2.1-MLX"

  static let qwen3AsrFiles: [Qwen3FileSpec] = [
    Qwen3FileSpec(
      path: "config.json",
      expectedSize: 7_187,
      expectedSha256: "923618cf5ca452fda0253a6be5c1a17f94a2e4851d3b98beb45848565587bd72"
    ),
    Qwen3FileSpec(
      path: "merges.txt",
      expectedSize: 1_671_853,
      expectedSha256: "8831e4f1a044471340f7c0a83d7bd71306a5b867e95fd870f74d0c5308a904d5"
    ),
    Qwen3FileSpec(
      path: "model.safetensors",
      expectedSize: 708_236_945,
      expectedSha256: "70c7e67e588062adce4f10796e47ad42ead51c6671eda61a0987eae38ca95ddf"
    ),
    Qwen3FileSpec(
      path: "model.safetensors.index.json",
      expectedSize: 71_814,
      expectedSha256: "e3bb80ef0fd42a5be07b04e90c97d60460bbde8af3531e0bfe9100a61404d81a"
    ),
    Qwen3FileSpec(
      path: "tokenizer_config.json",
      expectedSize: 12_487,
      expectedSha256: "4942d005604266809309cabc9f4e9cb89ce855d59b14681fdc0e1cc62ea26c4c"
    ),
    Qwen3FileSpec(
      path: "vocab.json",
      expectedSize: 2_776_833,
      expectedSha256: "ca10d7e9fb3ed18575dd1e277a2579c16d108e32f27439684afa0e10b1440910"
    ),
  ]

  static let sileroVadFiles: [Qwen3FileSpec] = [
    Qwen3FileSpec(
      path: "config.json",
      expectedSize: 456,
      expectedSha256: "59a798e628bf152b85db67cc5441cbc704b140a2e61854e2052d879c1d051813"
    ),
    Qwen3FileSpec(
      path: "model.safetensors",
      expectedSize: 1_237_580,
      expectedSha256: "8367dac03e6c9ae0e20b71886655e9b9cdc459eac66625e8afd770573e43bc0b"
    ),
  ]

  static func qwen3SmallRepos(
    asrDirectory: URL,
    vadDirectory: URL
  ) -> [Qwen3RepoSpec] {
    [
      Qwen3RepoSpec(
        repoId: qwen3AsrRepoId,
        label: "Soniqo Qwen3 0.6B",
        destinationDirectory: asrDirectory,
        files: qwen3AsrFiles
      ),
      Qwen3RepoSpec(
        repoId: sileroVadRepoId,
        label: "voice activity model",
        destinationDirectory: vadDirectory,
        files: sileroVadFiles
      ),
    ]
  }
}

private struct ModelScopeAPIResponse: Decodable {
  let code: Int?
  let success: Bool?
  let message: String?
  let data: ModelScopeData?

  enum CodingKeys: String, CodingKey {
    case code = "Code"
    case success = "Success"
    case message = "Message"
    case data = "Data"
  }
}

private struct ModelScopeData: Decodable {
  let files: [ModelScopeAPIFile]?

  enum CodingKeys: String, CodingKey {
    case files = "Files"
  }
}

private struct ModelScopeAPIFile: Decodable {
  let path: String
  let size: Int64?
  let sha256: String?

  enum CodingKeys: String, CodingKey {
    case path = "Path"
    case size = "Size"
    case sha256 = "Sha256"
  }
}

private struct DownloadWorkItem: Sendable {
  let key: String
  let repoId: String
  let repoLabel: String
  let destinationDirectory: URL
  let file: Qwen3FileSpec
}

private final class OverallProgressTracker: @unchecked Sendable {
  private let lock = NSLock()
  private var expectedBytesByKey: [String: Int64]
  private var downloadedBytesByKey: [String: Int64]
  private var lastReportedFraction: Double = -1
  private var lastReportTime: Date = .distantPast
  private let progressHandler: ((Double, String) -> Void)?

  init(
    items: [DownloadWorkItem],
    initialBytesByKey: [String: Int64],
    progressHandler: ((Double, String) -> Void)?
  ) {
    var expected: [String: Int64] = [:]
    var downloaded: [String: Int64] = [:]
    for item in items {
      expected[item.key] = max(0, item.file.expectedSize)
      downloaded[item.key] = min(max(0, item.file.expectedSize), max(0, initialBytesByKey[item.key] ?? 0))
    }
    self.expectedBytesByKey = expected
    self.downloadedBytesByKey = downloaded
    self.progressHandler = progressHandler
  }

  func updateExpectedSize(for key: String, expectedSize: Int64) {
    guard expectedSize > 0 else { return }
    lock.lock()
    expectedBytesByKey[key] = expectedSize
    if let current = downloadedBytesByKey[key], current > expectedSize {
      downloadedBytesByKey[key] = expectedSize
    }
    lock.unlock()
  }

  func updateDownloaded(
    for key: String,
    bytes: Int64,
    status: String,
    forceReport: Bool = false
  ) {
    guard let handler = progressHandler else { return }
    var callbackFraction: Double?

    lock.lock()
    let expected = expectedBytesByKey[key] ?? 0
    let clamped = expected > 0 ? min(expected, max(0, bytes)) : max(0, bytes)
    downloadedBytesByKey[key] = clamped

    let totalExpected = expectedBytesByKey.values.reduce(0, +)
    let totalDownloaded = downloadedBytesByKey.values.reduce(0, +)
    let fraction = totalExpected > 0
      ? min(1.0, max(0.0, Double(totalDownloaded) / Double(totalExpected)))
      : 0.0

    let now = Date()
    if forceReport
      || lastReportedFraction < 0
      || abs(fraction - lastReportedFraction) >= 0.005
      || now.timeIntervalSince(lastReportTime) >= 0.15
    {
      lastReportedFraction = fraction
      lastReportTime = now
      callbackFraction = fraction
    }
    lock.unlock()

    if let callbackFraction {
      handler(callbackFraction, status)
    }
  }
}

private enum AttemptFailure: Error {
  case download(Qwen3DownloadError, retryable: Bool)
  case rangeNotSatisfiable
  case invalidRangeResponse
  case cancelled
}

private final class StreamingFileTransfer: NSObject, URLSessionDataDelegate, URLSessionTaskDelegate,
  @unchecked Sendable
{
  private let lock = NSLock()
  private let url: URL
  private let partURL: URL
  private let fileName: String
  private let resumeOffset: Int64
  private let idleTimeoutSeconds: TimeInterval
  private let onBytesWritten: @Sendable (Int64) -> Void

  private var session: URLSession?
  private var dataTask: URLSessionDataTask?
  private var fileHandle: FileHandle?
  private var watchdog: DispatchSourceTimer?
  private var continuation: CheckedContinuation<Int64, Error>?
  private var hasResumed = false
  private var isCancelled = false
  private var lastActivity = Date()
  private var writtenBytes: Int64 = 0
  private var recordedFailure: AttemptFailure?

  init(
    url: URL,
    partURL: URL,
    fileName: String,
    resumeOffset: Int64,
    idleTimeoutSeconds: TimeInterval,
    onBytesWritten: @escaping @Sendable (Int64) -> Void
  ) {
    self.url = url
    self.partURL = partURL
    self.fileName = fileName
    self.resumeOffset = max(0, resumeOffset)
    self.idleTimeoutSeconds = max(0.2, idleTimeoutSeconds)
    self.onBytesWritten = onBytesWritten
    self.writtenBytes = max(0, resumeOffset)
  }

  func run() async throws -> Int64 {
    try await withTaskCancellationHandler {
      try await withCheckedThrowingContinuation { continuation in
        self.start(continuation: continuation)
      }
    } onCancel: {
      self.cancel()
    }
  }

  private func start(continuation: CheckedContinuation<Int64, Error>) {
    lock.lock()
    if isCancelled {
      hasResumed = true
      lock.unlock()
      continuation.resume(throwing: AttemptFailure.cancelled)
      return
    }
    self.continuation = continuation
    self.lastActivity = Date()

    let config = URLSessionConfiguration.ephemeral
    config.timeoutIntervalForRequest = idleTimeoutSeconds
    config.timeoutIntervalForResource = 60 * 60 * 4
    config.requestCachePolicy = .reloadIgnoringLocalCacheData
    config.urlCache = nil
    config.httpMaximumConnectionsPerHost = 2

    let session = URLSession(configuration: config, delegate: self, delegateQueue: nil)
    self.session = session

    var request = URLRequest(url: url)
    request.httpMethod = "GET"
    request.cachePolicy = .reloadIgnoringLocalCacheData
    request.timeoutInterval = idleTimeoutSeconds
    request.setValue("Aplo/1.0", forHTTPHeaderField: "User-Agent")
    if resumeOffset > 0 {
      request.setValue("bytes=\(resumeOffset)-", forHTTPHeaderField: "Range")
    }

    let task = session.dataTask(with: request)
    self.dataTask = task

    let timer = DispatchSource.makeTimerSource(queue: DispatchQueue.global(qos: .utility))
    let interval = min(1.0, max(0.05, idleTimeoutSeconds / 4.0))
    timer.schedule(deadline: .now() + interval, repeating: interval)
    timer.setEventHandler { [weak self] in
      self?.checkIdleTimeout()
    }
    self.watchdog = timer
    lock.unlock()

    timer.resume()
    task.resume()
  }

  private func checkIdleTimeout() {
    let timedOut: Bool
    lock.lock()
    timedOut = !hasResumed && Date().timeIntervalSince(lastActivity) >= idleTimeoutSeconds
    if timedOut && recordedFailure == nil {
      recordedFailure = .download(
        .timeout(
          "No data received for \(Int(idleTimeoutSeconds.rounded(.up)))s while downloading \(fileName)."
        ),
        retryable: true
      )
    }
    let taskToCancel = timedOut ? dataTask : nil
    lock.unlock()

    if timedOut {
      taskToCancel?.cancel()
    }
  }

  private func cancel() {
    lock.lock()
    isCancelled = true
    if recordedFailure == nil {
      recordedFailure = .cancelled
    }
    let taskToCancel = dataTask
    lock.unlock()
    taskToCancel?.cancel()
  }

  private func finish(with result: Result<Int64, Error>, invalidateImmediately: Bool) {
    lock.lock()
    if hasResumed {
      lock.unlock()
      return
    }
    hasResumed = true
    let cont = continuation
    continuation = nil
    let handle = fileHandle
    fileHandle = nil
    let timer = watchdog
    watchdog = nil
    let activeSession = session
    session = nil
    dataTask = nil
    lock.unlock()

    timer?.cancel()
    if let handle {
      try? handle.close()
    }
    if invalidateImmediately {
      activeSession?.invalidateAndCancel()
    } else {
      activeSession?.finishTasksAndInvalidate()
    }

    switch result {
    case .success(let bytes):
      cont?.resume(returning: bytes)
    case .failure(let error):
      cont?.resume(throwing: error)
    }
  }

  func urlSession(
    _ session: URLSession,
    task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest,
    completionHandler: @escaping (URLRequest?) -> Void
  ) {
    lock.lock()
    lastActivity = Date()
    lock.unlock()

    var redirected = request
    redirected.cachePolicy = .reloadIgnoringLocalCacheData
    redirected.timeoutInterval = idleTimeoutSeconds
    if resumeOffset > 0, redirected.value(forHTTPHeaderField: "Range") == nil {
      redirected.setValue("bytes=\(resumeOffset)-", forHTTPHeaderField: "Range")
    }
    completionHandler(redirected)
  }

  func urlSession(
    _ session: URLSession,
    dataTask: URLSessionDataTask,
    didReceive response: URLResponse,
    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
  ) {
    lock.lock()
    lastActivity = Date()
    lock.unlock()

    guard let http = response as? HTTPURLResponse else {
      recordAndCancel(
        .download(.network("Invalid HTTP response while downloading \(fileName)."), retryable: true),
        completionHandler: completionHandler
      )
      return
    }

    let statusCode = http.statusCode
    if statusCode == 416 {
      recordAndCancel(.rangeNotSatisfiable, completionHandler: completionHandler)
      return
    }

    let contentRangeHeader = http.value(forHTTPHeaderField: "Content-Range")
    let rangeStart = Qwen3ModelDownloader.parseContentRangeStart(contentRangeHeader)

    let shouldAppend: Bool
    if statusCode == 206 {
      if let rangeStart, rangeStart != resumeOffset {
        recordAndCancel(.invalidRangeResponse, completionHandler: completionHandler)
        return
      }
      shouldAppend = resumeOffset > 0
    } else if statusCode == 200 {
      if resumeOffset > 0, let rangeStart, rangeStart == resumeOffset {
        // ModelScope non-LFS files can return HTTP 200 with a valid Content-Range header.
        shouldAppend = true
      } else {
        shouldAppend = false
      }
    } else {
      let retryable = statusCode == 408 || statusCode == 429 || (500...599).contains(statusCode)
      recordAndCancel(
        .download(
          .network("HTTP \(statusCode) while downloading \(fileName) from \(url.host ?? url.absoluteString)."),
          retryable: retryable
        ),
        completionHandler: completionHandler
      )
      return
    }

    do {
      let parentDir = partURL.deletingLastPathComponent()
      try FileManager.default.createDirectory(at: parentDir, withIntermediateDirectories: true)

      let handle: FileHandle
      let startOffset: Int64
      if shouldAppend, FileManager.default.fileExists(atPath: partURL.path) {
        handle = try FileHandle(forUpdating: partURL)
        try handle.seek(toOffset: UInt64(resumeOffset))
        try handle.truncate(atOffset: UInt64(resumeOffset))
        startOffset = resumeOffset
      } else {
        if !FileManager.default.fileExists(atPath: partURL.path) {
          guard FileManager.default.createFile(atPath: partURL.path, contents: nil) else {
            throw NSError(
              domain: NSPOSIXErrorDomain,
              code: Int(errno == 0 ? EIO : errno),
              userInfo: [NSLocalizedDescriptionKey: "Could not create temporary file \(partURL.lastPathComponent)."]
            )
          }
        }
        handle = try FileHandle(forWritingTo: partURL)
        try handle.truncate(atOffset: 0)
        try handle.seek(toOffset: 0)
        startOffset = 0
      }

      lock.lock()
      self.fileHandle = handle
      self.writtenBytes = startOffset
      lock.unlock()

      if startOffset == 0 && resumeOffset > 0 {
        Qwen3ModelDownloader.log(
          "Server did not honor Range for \(fileName); restarting from byte 0."
        )
        onBytesWritten(0)
      }

      completionHandler(.allow)
    } catch {
      recordAndCancel(
        .download(
          .diskWrite(Qwen3ModelDownloader.describeDiskError(error, fileName: fileName)),
          retryable: false
        ),
        completionHandler: completionHandler
      )
    }
  }

  private func recordAndCancel(
    _ failure: AttemptFailure,
    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
  ) {
    lock.lock()
    if recordedFailure == nil {
      recordedFailure = failure
    }
    lock.unlock()
    completionHandler(.cancel)
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    guard !data.isEmpty else { return }

    lock.lock()
    lastActivity = Date()
    let handle = fileHandle
    let alreadyFailed = recordedFailure != nil
    lock.unlock()

    guard !alreadyFailed, let handle else { return }

    do {
      try handle.write(contentsOf: data)
      lock.lock()
      writtenBytes += Int64(data.count)
      let currentTotal = writtenBytes
      lock.unlock()
      onBytesWritten(currentTotal)
    } catch {
      lock.lock()
      if recordedFailure == nil {
        recordedFailure = .download(
          .diskWrite(Qwen3ModelDownloader.describeDiskError(error, fileName: fileName)),
          retryable: false
        )
      }
      lock.unlock()
      dataTask.cancel()
    }
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    lock.lock()
    let failure = recordedFailure
    let totalBytes = writtenBytes
    let cancelled = isCancelled
    lock.unlock()

    if let failure {
      finish(with: .failure(failure), invalidateImmediately: true)
      return
    }

    if let error {
      if cancelled {
        finish(with: .failure(AttemptFailure.cancelled), invalidateImmediately: true)
        return
      }
      let classified = Qwen3ModelDownloader.classifyTransportError(
        error,
        fileName: fileName,
        idleTimeoutSeconds: idleTimeoutSeconds
      )
      finish(with: .failure(classified), invalidateImmediately: true)
      return
    }

    finish(with: .success(totalBytes), invalidateImmediately: false)
  }
}

enum Qwen3ModelDownloader {
  static func log(_ message: String) {
    let line = "[aplo-downloader] \(message)\n"
    fputs(line, stderr)
    fflush(stderr)
  }

  static func parseContentRangeStart(_ header: String?) -> Int64? {
    guard let header else { return nil }
    let trimmed = header.trimmingCharacters(in: .whitespacesAndNewlines)
    guard trimmed.lowercased().hasPrefix("bytes ") else { return nil }
    let spec = trimmed.dropFirst(6).trimmingCharacters(in: .whitespaces)
    guard let dashIndex = spec.firstIndex(of: "-") else { return nil }
    return Int64(spec[..<dashIndex])
  }

  static func parseModelScopeManifest(data: Data) throws -> [String: ModelScopeRepoFile] {
    let response: ModelScopeAPIResponse
    do {
      response = try JSONDecoder().decode(ModelScopeAPIResponse.self, from: data)
    } catch {
      throw Qwen3DownloadError.network("Failed to parse ModelScope file list: \(error.localizedDescription)")
    }

    if let success = response.success, !success {
      throw Qwen3DownloadError.network(
        "ModelScope API error: \(response.message ?? "unknown error")"
      )
    }
    if let code = response.code, code != 200 {
      throw Qwen3DownloadError.network(
        "ModelScope API returned code \(code): \(response.message ?? "unknown error")"
      )
    }
    guard let files = response.data?.files, !files.isEmpty else {
      throw Qwen3DownloadError.network("ModelScope file list response contained no files.")
    }

    var map: [String: ModelScopeRepoFile] = [:]
    for entry in files {
      let sha = entry.sha256?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
      map[entry.path] = ModelScopeRepoFile(
        path: entry.path,
        size: entry.size ?? 0,
        sha256: (sha?.isEmpty == false) ? sha : nil
      )
    }
    return map
  }

  static func sha256Hex(of fileURL: URL) throws -> String {
    let handle = try FileHandle(forReadingFrom: fileURL)
    defer { try? handle.close() }
    var hasher = SHA256()
    let bufferSize = 256 * 1024
    while true {
      let chunk = try autoreleasepool { () -> Data? in
        try handle.read(upToCount: bufferSize)
      }
      guard let chunk, !chunk.isEmpty else {
        break
      }
      hasher.update(data: chunk)
    }
    let digest = hasher.finalize()
    return digest.map { String(format: "%02x", $0) }.joined()
  }

  static func fileSize(at url: URL) -> Int64? {
    guard let attrs = try? FileManager.default.attributesOfItem(atPath: url.path),
      let size = attrs[.size] as? NSNumber
    else {
      return nil
    }
    return size.int64Value
  }

  static func isRegularFile(at url: URL) -> Bool {
    var isDir = ObjCBool(false)
    return FileManager.default.fileExists(atPath: url.path, isDirectory: &isDir) && !isDir.boolValue
  }

  static func verifyFile(
    at url: URL,
    expectedSize: Int64?,
    expectedSha256: String?,
    fileName: String
  ) throws {
    guard isRegularFile(at: url), let actualSize = fileSize(at: url) else {
      throw Qwen3DownloadError.verification("Missing file \(fileName) after download.")
    }

    if let expectedSize, expectedSize > 0, actualSize != expectedSize {
      throw Qwen3DownloadError.verification(
        "Size mismatch for \(fileName): expected \(expectedSize) bytes, got \(actualSize) bytes."
      )
    }

    if let expected = expectedSha256?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(),
      !expected.isEmpty
    {
      let actual: String
      do {
        actual = try sha256Hex(of: url)
      } catch {
        throw Qwen3DownloadError.diskWrite(describeDiskError(error, fileName: fileName))
      }
      if actual != expected {
        throw Qwen3DownloadError.verification(
          "SHA-256 mismatch for \(fileName): expected \(expected), got \(actual)."
        )
      }
    }
  }

  static func atomicRename(from partURL: URL, to finalURL: URL, fileName: String) throws {
    if Darwin.rename(partURL.path, finalURL.path) != 0 {
      let code = errno
      let message = String(cString: strerror(code))
      throw Qwen3DownloadError.diskWrite(
        "Could not finalize \(fileName): \(message) (errno \(code))."
      )
    }
  }

  static func downloadQwen3Small(
    asrDirectory: URL,
    vadDirectory: URL,
    sourceSetting: String?,
    config: Qwen3DownloaderConfig = .default,
    progressHandler: ((Double, String) -> Void)?
  ) async throws {
    let repos = Qwen3ModelManifests.qwen3SmallRepos(
      asrDirectory: asrDirectory,
      vadDirectory: vadDirectory
    )
    let sources = Qwen3DownloadSource.resolveSources(from: sourceSetting)
    try await download(
      repos: repos,
      sources: sources,
      config: config,
      progressHandler: progressHandler
    )
  }

  static func download(
    repos: [Qwen3RepoSpec],
    sources: [Qwen3DownloadSource],
    config: Qwen3DownloaderConfig = .default,
    progressHandler: ((Double, String) -> Void)?
  ) async throws {
    guard !sources.isEmpty else {
      throw Qwen3DownloadError.network("No download sources configured.")
    }

    for repo in repos {
      do {
        try FileManager.default.createDirectory(
          at: repo.destinationDirectory,
          withIntermediateDirectories: true
        )
      } catch {
        throw Qwen3DownloadError.diskWrite(describeDiskError(error, fileName: repo.repoId))
      }
    }

    var allItems: [DownloadWorkItem] = []
    var initialBytes: [String: Int64] = [:]

    for repo in repos {
      for file in repo.files {
        let key = "\(repo.repoId)/\(file.path)"
        let item = DownloadWorkItem(
          key: key,
          repoId: repo.repoId,
          repoLabel: repo.label,
          destinationDirectory: repo.destinationDirectory,
          file: file
        )
        allItems.append(item)

        let finalURL = repo.destinationDirectory.appendingPathComponent(file.path)
        let partURL = partFileURL(for: finalURL)
        if isExistingFileValid(finalURL: finalURL, file: file) {
          initialBytes[key] = file.expectedSize
        } else if let existingPartSize = fileSize(at: partURL), existingPartSize > 0 {
          initialBytes[key] = min(existingPartSize, file.expectedSize)
        } else {
          initialBytes[key] = 0
        }
      }
    }

    let tracker = OverallProgressTracker(
      items: allItems,
      initialBytesByKey: initialBytes,
      progressHandler: progressHandler
    )

    if allItems.allSatisfy({ item in
      let finalURL = item.destinationDirectory.appendingPathComponent(item.file.path)
      return isExistingFileValid(finalURL: finalURL, file: item.file)
    }) {
      progressHandler?(1.0, "Model files ready.")
      return
    }

    var sourceErrors: [(Qwen3DownloadSource, Qwen3DownloadError)] = []

    for (index, source) in sources.enumerated() {
      try Task.checkCancellation()
      log("Trying download source \(index + 1)/\(sources.count): \(source.displayName)")

      do {
        let resolvedItems = try await resolveWorkItems(
          for: repos,
          source: source,
          config: config
        )
        for item in resolvedItems {
          tracker.updateExpectedSize(for: item.key, expectedSize: item.file.expectedSize)
        }

        try await downloadAllItems(
          items: resolvedItems,
          source: source,
          config: config,
          tracker: tracker
        )

        progressHandler?(1.0, "Download complete.")
        log("Completed download from \(source.displayName).")
        return
      } catch is CancellationError {
        throw CancellationError()
      } catch let error as Qwen3DownloadError {
        if error.isLocalDiskFailure {
          throw error
        }
        log("Source \(source.displayName) failed: \(error.localizedDescription)")
        sourceErrors.append((source, error))
      } catch {
        let wrapped = Qwen3DownloadError.network(error.localizedDescription)
        log("Source \(source.displayName) failed: \(wrapped.localizedDescription)")
        sourceErrors.append((source, wrapped))
      }
    }

    throw combineSourceErrors(sourceErrors)
  }

  private static func resolveWorkItems(
    for repos: [Qwen3RepoSpec],
    source: Qwen3DownloadSource,
    config: Qwen3DownloaderConfig
  ) async throws -> [DownloadWorkItem] {
    var items: [DownloadWorkItem] = []

    for repo in repos {
      let needsDownload = repo.files.contains { file in
        let finalURL = repo.destinationDirectory.appendingPathComponent(file.path)
        return !isExistingFileValid(finalURL: finalURL, file: file)
      }

      var manifestMap: [String: ModelScopeRepoFile]?
      if case .modelScope = source, needsDownload {
        manifestMap = try await fetchModelScopeManifest(repoId: repo.repoId, config: config)
      }

      for file in repo.files {
        let key = "\(repo.repoId)/\(file.path)"
        let resolvedFile: Qwen3FileSpec
        if let manifestMap {
          guard let remote = manifestMap[file.path] else {
            throw Qwen3DownloadError.network(
              "ModelScope file list for \(repo.repoId) is missing \(file.path)."
            )
          }
          resolvedFile = Qwen3FileSpec(
            path: file.path,
            expectedSize: remote.size > 0 ? remote.size : file.expectedSize,
            expectedSha256: remote.sha256 ?? file.expectedSha256
          )
        } else {
          resolvedFile = file
        }

        items.append(
          DownloadWorkItem(
            key: key,
            repoId: repo.repoId,
            repoLabel: repo.label,
            destinationDirectory: repo.destinationDirectory,
            file: resolvedFile
          )
        )
      }
    }

    return items
  }

  private static func fetchModelScopeManifest(
    repoId: String,
    config: Qwen3DownloaderConfig
  ) async throws -> [String: ModelScopeRepoFile] {
    guard let url = Qwen3DownloadSource.modelScope.modelScopeManifestURL(repoId: repoId) else {
      throw Qwen3DownloadError.network("Invalid ModelScope manifest URL for \(repoId).")
    }

    let maxAttempts = max(1, config.maxRetriesPerFile)
    var lastError: Qwen3DownloadError = .network("Failed to fetch ModelScope manifest for \(repoId).")

    for attempt in 1...maxAttempts {
      try Task.checkCancellation()
      do {
        let data = try await fetchSmallData(url: url, timeoutSeconds: config.idleTimeoutSeconds)
        return try parseModelScopeManifest(data: data)
      } catch is CancellationError {
        throw CancellationError()
      } catch let failure as AttemptFailure {
        switch failure {
        case .cancelled:
          throw CancellationError()
        case .download(let downloadError, let retryable):
          lastError = downloadError
          if !retryable || attempt == maxAttempts {
            throw downloadError
          }
        case .rangeNotSatisfiable, .invalidRangeResponse:
          throw lastError
        }
      } catch let downloadError as Qwen3DownloadError {
        lastError = downloadError
        if attempt == maxAttempts {
          throw downloadError
        }
      } catch {
        lastError = .network(error.localizedDescription)
        if attempt == maxAttempts {
          throw lastError
        }
      }

      let delay = config.retryBaseDelaySeconds * Double(attempt)
      try await Task.sleep(nanoseconds: UInt64(max(0.05, delay) * 1_000_000_000))
    }

    throw lastError
  }

  private static func fetchSmallData(url: URL, timeoutSeconds: TimeInterval) async throws -> Data {
    let sessionConfig = URLSessionConfiguration.ephemeral
    sessionConfig.timeoutIntervalForRequest = timeoutSeconds
    sessionConfig.timeoutIntervalForResource = timeoutSeconds
    sessionConfig.requestCachePolicy = .reloadIgnoringLocalCacheData
    sessionConfig.urlCache = nil

    let session = URLSession(configuration: sessionConfig)
    defer { session.invalidateAndCancel() }

    var request = URLRequest(url: url)
    request.httpMethod = "GET"
    request.timeoutInterval = timeoutSeconds
    request.setValue("Aplo/1.0", forHTTPHeaderField: "User-Agent")

    do {
      let (data, response) = try await session.data(for: request)
      guard let http = response as? HTTPURLResponse else {
        throw AttemptFailure.download(
          .network("Invalid HTTP response from \(url.host ?? url.absoluteString)."),
          retryable: true
        )
      }
      guard (200...299).contains(http.statusCode) else {
        let retryable = http.statusCode == 408 || http.statusCode == 429
          || (500...599).contains(http.statusCode)
        throw AttemptFailure.download(
          .network("HTTP \(http.statusCode) while fetching file list from \(url.host ?? url.absoluteString)."),
          retryable: retryable
        )
      }
      return data
    } catch let failure as AttemptFailure {
      throw failure
    } catch is CancellationError {
      throw CancellationError()
    } catch {
      throw classifyTransportError(
        error,
        fileName: url.lastPathComponent,
        idleTimeoutSeconds: timeoutSeconds
      )
    }
  }

  private static func downloadAllItems(
    items: [DownloadWorkItem],
    source: Qwen3DownloadSource,
    config: Qwen3DownloaderConfig,
    tracker: OverallProgressTracker
  ) async throws {
    let concurrency = max(1, min(2, config.maxConcurrency))
    var pending: [DownloadWorkItem] = []

    for item in items {
      let finalURL = item.destinationDirectory.appendingPathComponent(item.file.path)
      let partURL = partFileURL(for: finalURL)
      if isExistingFileValid(finalURL: finalURL, file: item.file) {
        try? FileManager.default.removeItem(at: partURL)
        tracker.updateDownloaded(
          for: item.key,
          bytes: item.file.expectedSize,
          status: "Downloading \(item.repoLabel)...",
          forceReport: false
        )
      } else {
        pending.append(item)
      }
    }

    guard !pending.isEmpty else {
      return
    }

    try await withThrowingTaskGroup(of: Void.self) { group in
      var nextIndex = 0

      func enqueueNext() {
        guard nextIndex < pending.count else { return }
        let item = pending[nextIndex]
        nextIndex += 1
        group.addTask {
          try await downloadSingleFileWithRetries(
            item: item,
            source: source,
            config: config,
            tracker: tracker
          )
        }
      }

      for _ in 0..<min(concurrency, pending.count) {
        enqueueNext()
      }

      while try await group.next() != nil {
        enqueueNext()
      }
    }
  }

  private static func downloadSingleFileWithRetries(
    item: DownloadWorkItem,
    source: Qwen3DownloadSource,
    config: Qwen3DownloaderConfig,
    tracker: OverallProgressTracker
  ) async throws {
    let finalURL = item.destinationDirectory.appendingPathComponent(item.file.path)
    let partURL = partFileURL(for: finalURL)

    if isExistingFileValid(finalURL: finalURL, file: item.file) {
      try? FileManager.default.removeItem(at: partURL)
      tracker.updateDownloaded(
        for: item.key,
        bytes: item.file.expectedSize,
        status: "Downloading \(item.repoLabel)...",
        forceReport: true
      )
      return
    }

    guard let downloadURL = source.fileURL(repoId: item.repoId, filePath: item.file.path) else {
      throw Qwen3DownloadError.network(
        "Could not build download URL for \(item.repoId)/\(item.file.path) on \(source.displayName)."
      )
    }

    let maxAttempts = max(1, config.maxRetriesPerFile)
    var lastError: Qwen3DownloadError = .network("Failed to download \(item.file.path).")

    for attempt in 1...maxAttempts {
      try Task.checkCancellation()

      var resumeOffset = fileSize(at: partURL) ?? 0
      if item.file.expectedSize > 0 && resumeOffset > item.file.expectedSize {
        log("Removing oversized .part for \(item.file.path) (\(resumeOffset) > \(item.file.expectedSize)).")
        try? FileManager.default.removeItem(at: partURL)
        resumeOffset = 0
      } else if item.file.expectedSize > 0 && resumeOffset == item.file.expectedSize {
        // Complete .part file already on disk (e.g., interrupted right before rename).
        do {
          try verifyFile(
            at: partURL,
            expectedSize: item.file.expectedSize,
            expectedSha256: item.file.expectedSha256,
            fileName: item.file.path
          )
          try atomicRename(from: partURL, to: finalURL, fileName: item.file.path)
          tracker.updateDownloaded(
            for: item.key,
            bytes: item.file.expectedSize,
            status: "Downloading \(item.repoLabel)...",
            forceReport: true
          )
          return
        } catch let error as Qwen3DownloadError where error.isLocalDiskFailure {
          throw error
        } catch {
          log("Existing complete .part for \(item.file.path) failed verification; restarting.")
          try? FileManager.default.removeItem(at: partURL)
          resumeOffset = 0
        }
      }

      if resumeOffset > 0 {
        log(
          "Resuming \(item.repoId)/\(item.file.path) from existing .part (\(resumeOffset) bytes) via \(source.displayName) (attempt \(attempt)/\(maxAttempts))."
        )
      } else {
        log(
          "Downloading \(item.repoId)/\(item.file.path) via \(source.displayName) (attempt \(attempt)/\(maxAttempts))."
        )
      }

      tracker.updateDownloaded(
        for: item.key,
        bytes: resumeOffset,
        status: "Downloading \(item.repoLabel) (\(item.file.path))...",
        forceReport: attempt == 1
      )

      let transfer = StreamingFileTransfer(
        url: downloadURL,
        partURL: partURL,
        fileName: item.file.path,
        resumeOffset: resumeOffset,
        idleTimeoutSeconds: config.idleTimeoutSeconds
      ) { bytesWritten in
        tracker.updateDownloaded(
          for: item.key,
          bytes: bytesWritten,
          status: "Downloading \(item.repoLabel) (\(item.file.path))...",
          forceReport: false
        )
      }

      do {
        _ = try await transfer.run()
        tracker.updateDownloaded(
          for: item.key,
          bytes: item.file.expectedSize,
          status: "Verifying \(item.file.path)...",
          forceReport: true
        )
        try verifyFile(
          at: partURL,
          expectedSize: item.file.expectedSize,
          expectedSha256: item.file.expectedSha256,
          fileName: item.file.path
        )
        try atomicRename(from: partURL, to: finalURL, fileName: item.file.path)
        tracker.updateDownloaded(
          for: item.key,
          bytes: item.file.expectedSize,
          status: "Downloading \(item.repoLabel)...",
          forceReport: true
        )
        return
      } catch is CancellationError {
        throw CancellationError()
      } catch let failure as AttemptFailure {
        switch failure {
        case .cancelled:
          throw CancellationError()
        case .rangeNotSatisfiable:
          if item.file.expectedSize > 0, (fileSize(at: partURL) ?? 0) == item.file.expectedSize {
            do {
              try verifyFile(
                at: partURL,
                expectedSize: item.file.expectedSize,
                expectedSha256: item.file.expectedSha256,
                fileName: item.file.path
              )
              try atomicRename(from: partURL, to: finalURL, fileName: item.file.path)
              tracker.updateDownloaded(
                for: item.key,
                bytes: item.file.expectedSize,
                status: "Downloading \(item.repoLabel)...",
                forceReport: true
              )
              return
            } catch {
              try? FileManager.default.removeItem(at: partURL)
            }
          } else {
            try? FileManager.default.removeItem(at: partURL)
          }
          lastError = .network("Server returned HTTP 416 for \(item.file.path).")
        case .invalidRangeResponse:
          try? FileManager.default.removeItem(at: partURL)
          lastError = .network("Server returned mismatched Content-Range for \(item.file.path).")
        case .download(let downloadError, let retryable):
          if downloadError.isLocalDiskFailure {
            throw downloadError
          }
          lastError = downloadError
          if !retryable || attempt == maxAttempts {
            throw downloadError
          }
        }
      } catch let downloadError as Qwen3DownloadError {
        if downloadError.isLocalDiskFailure {
          throw downloadError
        }
        if case .verification = downloadError {
          // Discard corrupted partial data before retrying or failing over.
          try? FileManager.default.removeItem(at: partURL)
          tracker.updateDownloaded(
            for: item.key,
            bytes: 0,
            status: "Retrying \(item.file.path)...",
            forceReport: true
          )
        }
        lastError = downloadError
        if attempt == maxAttempts {
          throw downloadError
        }
      } catch {
        lastError = .network(error.localizedDescription)
        if attempt == maxAttempts {
          throw lastError
        }
      }

      if attempt < maxAttempts {
        let delay = config.retryBaseDelaySeconds * Double(attempt)
        try await Task.sleep(nanoseconds: UInt64(max(0.05, delay) * 1_000_000_000))
      }
    }

    throw lastError
  }

  private static func isExistingFileValid(finalURL: URL, file: Qwen3FileSpec) -> Bool {
    do {
      try verifyFile(
        at: finalURL,
        expectedSize: file.expectedSize,
        expectedSha256: file.expectedSha256,
        fileName: file.path
      )
      return true
    } catch {
      return false
    }
  }

  static func partFileURL(for finalURL: URL) -> URL {
    finalURL.appendingPathExtension("part")
  }

  static func describeDiskError(_ error: Error, fileName: String) -> String {
    let nsError = error as NSError
    if nsError.domain == NSCocoaErrorDomain && nsError.code == NSFileWriteOutOfSpaceError {
      return "Not enough disk space to save \(fileName)."
    }
    if nsError.domain == NSPOSIXErrorDomain && nsError.code == Int(ENOSPC) {
      return "Not enough disk space to save \(fileName)."
    }
    if let underlying = nsError.userInfo[NSUnderlyingErrorKey] as? NSError,
      underlying.domain == NSPOSIXErrorDomain && underlying.code == Int(ENOSPC)
    {
      return "Not enough disk space to save \(fileName)."
    }
    return "Failed to write \(fileName): \(error.localizedDescription)"
  }

  fileprivate static func classifyTransportError(
    _ error: Error,
    fileName: String,
    idleTimeoutSeconds: TimeInterval
  ) -> AttemptFailure {
    if error is CancellationError {
      return .cancelled
    }

    let nsError = error as NSError
    if nsError.domain == NSURLErrorDomain {
      switch nsError.code {
      case NSURLErrorCancelled:
        return .cancelled
      case NSURLErrorTimedOut:
        return .download(
          .timeout(
            "Timed out after \(Int(idleTimeoutSeconds.rounded(.up)))s while downloading \(fileName)."
          ),
          retryable: true
        )
      case NSURLErrorNotConnectedToInternet,
        NSURLErrorDataNotAllowed,
        NSURLErrorInternationalRoamingOff:
        return .download(
          .network("No internet connection while downloading \(fileName)."),
          retryable: false
        )
      case NSURLErrorCannotConnectToHost,
        NSURLErrorCannotFindHost,
        NSURLErrorDNSLookupFailed:
        return .download(
          .network("Could not connect to server while downloading \(fileName): \(error.localizedDescription)"),
          retryable: false
        )
      case NSURLErrorNetworkConnectionLost,
        NSURLErrorResourceUnavailable,
        NSURLErrorCannotLoadFromNetwork:
        return .download(
          .network("Connection interrupted while downloading \(fileName): \(error.localizedDescription)"),
          retryable: true
        )
      default:
        return .download(
          .network("Network error while downloading \(fileName): \(error.localizedDescription)"),
          retryable: true
        )
      }
    }

    return .download(
      .network("Failed to download \(fileName): \(error.localizedDescription)"),
      retryable: true
    )
  }

  private static func combineSourceErrors(
    _ errors: [(Qwen3DownloadSource, Qwen3DownloadError)]
  ) -> Qwen3DownloadError {
    if errors.count == 1, let only = errors.first {
      return only.1
    }

    let summary = errors
      .map { "\($0.0.displayName): \($0.1.localizedDescription)" }
      .joined(separator: "; ")

    if errors.contains(where: { if case .diskWrite = $0.1 { return true }; return false }) {
      return .diskWrite("All download sources failed (\(summary))")
    }
    if errors.contains(where: { if case .verification = $0.1 { return true }; return false }) {
      return .verification("All download sources failed (\(summary))")
    }
    if errors.contains(where: { if case .timeout = $0.1 { return true }; return false }) {
      return .timeout("All download sources failed (\(summary))")
    }
    return .network("All download sources failed (\(summary))")
  }
}
