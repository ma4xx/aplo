import CryptoKit
import Darwin
import Foundation

private final class LocalTestHTTPServer: @unchecked Sendable {
  enum Mode {
    case rangeSupported
    case ignoreRange
    case corruptBody
    case stall
    case statusError(Int)
  }

  private let lock = NSLock()
  private let files: [String: Data]
  private let mode: Mode
  private var listenFD: Int32 = -1
  private var isStopped = false
  private var recordedRangeHeaders: [String] = []
  private var recordedPaths: [String] = []
  private var thread: Thread?

  let port: UInt16

  var baseURL: String {
    "http://127.0.0.1:\(port)"
  }

  var rangeHeaders: [String] {
    lock.lock()
    defer { lock.unlock() }
    return recordedRangeHeaders
  }

  var requestPaths: [String] {
    lock.lock()
    defer { lock.unlock() }
    return recordedPaths
  }

  init(files: [String: Data], mode: Mode) throws {
    self.files = files
    self.mode = mode

    let fd = socket(AF_INET, SOCK_STREAM, 0)
    guard fd >= 0 else {
      throw NSError(domain: NSPOSIXErrorDomain, code: Int(errno))
    }

    var yes: Int32 = 1
    setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &yes, socklen_t(MemoryLayout<Int32>.size))

    var addr = sockaddr_in()
    addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
    addr.sin_family = sa_family_t(AF_INET)
    addr.sin_port = 0
    addr.sin_addr = in_addr(s_addr: inet_addr("127.0.0.1"))

    let bindResult = withUnsafePointer(to: &addr) { ptr in
      ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockPtr in
        bind(fd, sockPtr, socklen_t(MemoryLayout<sockaddr_in>.size))
      }
    }
    guard bindResult == 0 else {
      let code = errno
      close(fd)
      throw NSError(domain: NSPOSIXErrorDomain, code: Int(code))
    }

    guard listen(fd, 16) == 0 else {
      let code = errno
      close(fd)
      throw NSError(domain: NSPOSIXErrorDomain, code: Int(code))
    }

    var boundAddr = sockaddr_in()
    var addrLen = socklen_t(MemoryLayout<sockaddr_in>.size)
    let nameResult = withUnsafeMutablePointer(to: &boundAddr) { ptr in
      ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockPtr in
        getsockname(fd, sockPtr, &addrLen)
      }
    }
    guard nameResult == 0 else {
      let code = errno
      close(fd)
      throw NSError(domain: NSPOSIXErrorDomain, code: Int(code))
    }

    self.listenFD = fd
    self.port = UInt16(bigEndian: boundAddr.sin_port)

    let worker = Thread { [weak self] in
      self?.acceptLoop()
    }
    self.thread = worker
    worker.start()
  }

  func stop() {
    lock.lock()
    isStopped = true
    let fd = listenFD
    listenFD = -1
    lock.unlock()

    if fd >= 0 {
      shutdown(fd, SHUT_RDWR)
      close(fd)
    }
  }

  private func acceptLoop() {
    while true {
      lock.lock()
      let stopped = isStopped
      let fd = listenFD
      lock.unlock()
      if stopped || fd < 0 {
        break
      }

      var clientAddr = sockaddr_in()
      var clientLen = socklen_t(MemoryLayout<sockaddr_in>.size)
      let clientFD = withUnsafeMutablePointer(to: &clientAddr) { ptr in
        ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockPtr in
          accept(fd, sockPtr, &clientLen)
        }
      }
      if clientFD < 0 {
        continue
      }

      DispatchQueue.global(qos: .utility).async { [weak self] in
        self?.handleClient(clientFD)
      }
    }
  }

  private func handleClient(_ clientFD: Int32) {
    defer { close(clientFD) }

    var buffer = [UInt8](repeating: 0, count: 16_384)
    var requestData = Data()
    while true {
      let n = read(clientFD, &buffer, buffer.count)
      if n <= 0 {
        return
      }
      requestData.append(buffer, count: n)
      if requestData.range(of: Data("\r\n\r\n".utf8)) != nil {
        break
      }
    }

    guard let requestText = String(data: requestData, encoding: .utf8) else {
      return
    }
    let lines = requestText.components(separatedBy: "\r\n")
    guard let requestLine = lines.first else {
      return
    }
    let parts = requestLine.split(separator: " ")
    guard parts.count >= 2 else {
      return
    }
    let path = String(parts[1])

    var rangeHeader: String?
    for line in lines.dropFirst() {
      if line.lowercased().hasPrefix("range:") {
        rangeHeader = String(line.dropFirst(6)).trimmingCharacters(in: .whitespaces)
      }
    }

    lock.lock()
    recordedPaths.append(path)
    if let rangeHeader {
      recordedRangeHeaders.append(rangeHeader)
    }
    lock.unlock()

    switch mode {
    case .stall:
      let header = "HTTP/1.1 200 OK\r\nContent-Length: 1024\r\nConnection: close\r\n\r\n"
      writeAll(clientFD, Data(header.utf8))
      Thread.sleep(forTimeInterval: 3.0)
      return

    case .statusError(let code):
      let response = "HTTP/1.1 \(code) Error\r\nContent-Length: 5\r\nConnection: close\r\n\r\nerror"
      writeAll(clientFD, Data(response.utf8))
      return

    case .rangeSupported, .ignoreRange, .corruptBody:
      guard let payload = files[path] else {
        let response = "HTTP/1.1 404 Not Found\r\nContent-Length: 9\r\nConnection: close\r\n\r\nnot found"
        writeAll(clientFD, Data(response.utf8))
        return
      }

      var body = payload
      if case .corruptBody = mode, !body.isEmpty {
        body[0] ^= 0xFF
      }

      if case .rangeSupported = mode,
        let rangeHeader,
        rangeHeader.lowercased().hasPrefix("bytes=")
      {
        let rangeSpec = String(rangeHeader.dropFirst(6))
        let bounds = rangeSpec.split(separator: "-", omittingEmptySubsequences: false)
        if let start = Int(bounds[0]), start >= 0, start < body.count {
          let end: Int
          if bounds.count > 1, !bounds[1].isEmpty, let parsedEnd = Int(bounds[1]) {
            end = min(body.count - 1, parsedEnd)
          } else {
            end = body.count - 1
          }
          let slice = body.subdata(in: start..<(end + 1))
          let header =
            "HTTP/1.1 206 Partial Content\r\n"
            + "Content-Length: \(slice.count)\r\n"
            + "Content-Range: bytes \(start)-\(end)/\(body.count)\r\n"
            + "Accept-Ranges: bytes\r\n"
            + "Connection: close\r\n\r\n"
          writeAll(clientFD, Data(header.utf8))
          writeAll(clientFD, slice)
          return
        } else {
          let response =
            "HTTP/1.1 416 Range Not Satisfiable\r\n"
            + "Content-Range: bytes */\(body.count)\r\n"
            + "Content-Length: 0\r\n"
            + "Connection: close\r\n\r\n"
          writeAll(clientFD, Data(response.utf8))
          return
        }
      }

      let header =
        "HTTP/1.1 200 OK\r\n"
        + "Content-Length: \(body.count)\r\n"
        + "Connection: close\r\n\r\n"
      writeAll(clientFD, Data(header.utf8))
      writeAll(clientFD, body)
    }
  }

  private func writeAll(_ fd: Int32, _ data: Data) {
    data.withUnsafeBytes { rawBuffer in
      guard let base = rawBuffer.baseAddress else { return }
      var written = 0
      while written < data.count {
        let n = write(fd, base.advanced(by: written), data.count - written)
        if n <= 0 {
          return
        }
        written += n
      }
    }
  }
}

@main
enum Qwen3ModelDownloaderTests {
  static func main() async {
    do {
      testSourceListResolution()
      testModelScopeManifestAndContentRangeParsing()
      try await testPartRangeResume()
      try await testRestartWhenServerIgnoresRange()
      try await testChecksumVerificationFailureAndFailover()
      try await testSkipAlreadyVerifiedFiles()
      try await testIdleTimeout()
      print("ALL Qwen3ModelDownloaderTests PASSED (7/7)")
    } catch {
      fputs("Qwen3ModelDownloaderTests FAILED: \(error)\n", stderr)
      exit(1)
    }
  }

  private static func expect(_ condition: @autoclosure () throws -> Bool, _ message: String) {
    do {
      guard try condition() else {
        fputs("ASSERTION FAILED: \(message)\n", stderr)
        exit(1)
      }
    } catch {
      fputs("ASSERTION THREW (\(error)): \(message)\n", stderr)
      exit(1)
    }
  }

  private static func sha256Hex(_ data: Data) -> String {
    SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
  }

  private static func makeTempDir(_ label: String) throws -> URL {
    let dir = URL(fileURLWithPath: "/tmp")
      .appendingPathComponent("aplo-downloader-test-\(label)-\(UUID().uuidString)", isDirectory: true)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    return dir
  }

  private static func testSourceListResolution() {
    expect(
      Qwen3DownloadSource.resolveSources(from: nil) == [.modelScope, .huggingFace],
      "nil should default to [modelScope, huggingFace]"
    )
    expect(
      Qwen3DownloadSource.resolveSources(from: "") == [.modelScope, .huggingFace],
      "empty string should default to [modelScope, huggingFace]"
    )
    expect(
      Qwen3DownloadSource.resolveSources(from: "ModelScope") == [.modelScope, .huggingFace],
      "modelscope should resolve to [modelScope, huggingFace]"
    )
    expect(
      Qwen3DownloadSource.resolveSources(from: "huggingface") == [.huggingFace, .modelScope],
      "huggingface should resolve to [huggingFace, modelScope]"
    )
    expect(
      Qwen3DownloadSource.resolveSources(from: "https://hf.example.com///")
        == [.customHuggingFace(baseURL: "https://hf.example.com"), .modelScope, .huggingFace],
      "custom URL should strip trailing slashes and fall back to modelScope then huggingFace"
    )
    expect(
      Qwen3DownloadSource.resolveSources(from: "http://127.0.0.1:9")
        == [.customHuggingFace(baseURL: "http://127.0.0.1:9"), .modelScope, .huggingFace],
      "loopback custom URL should resolve with fallbacks"
    )
    expect(
      Qwen3DownloadSource.resolveSources(from: "https://huggingface.co/")
        == [.huggingFace, .modelScope],
      "official HF URL should deduplicate"
    )
    expect(
      Qwen3DownloadSource.resolveSources(from: "not-a-valid-source")
        == [.modelScope, .huggingFace],
      "invalid string should fall back to default"
    )

    expect(
      Qwen3DownloadSource.modelScope.fileURL(
        repoId: "aufklarer/Qwen3-ASR-0.6B-MLX-4bit",
        filePath: "model.safetensors"
      )?.absoluteString
        == "https://www.modelscope.cn/models/aufklarer/Qwen3-ASR-0.6B-MLX-4bit/resolve/master/model.safetensors",
      "ModelScope download URL format mismatch"
    )
    expect(
      Qwen3DownloadSource.huggingFace.fileURL(
        repoId: "aufklarer/Qwen3-ASR-0.6B-MLX-4bit",
        filePath: "model.safetensors"
      )?.absoluteString
        == "https://huggingface.co/aufklarer/Qwen3-ASR-0.6B-MLX-4bit/resolve/main/model.safetensors",
      "Hugging Face download URL format mismatch"
    )
    expect(
      Qwen3DownloadSource.customHuggingFace(baseURL: "https://mirror.local").fileURL(
        repoId: "aufklarer/Silero-VAD-v6.2.1-MLX",
        filePath: "config.json"
      )?.absoluteString
        == "https://mirror.local/aufklarer/Silero-VAD-v6.2.1-MLX/resolve/main/config.json",
      "Custom HF download URL format mismatch"
    )
  }

  private static func testModelScopeManifestAndContentRangeParsing() {
    expect(
      Qwen3ModelDownloader.parseContentRangeStart("bytes 0-99/456") == 0,
      "parseContentRangeStart failed for 0-99/456"
    )
    expect(
      Qwen3ModelDownloader.parseContentRangeStart("bytes 65536-131071/131072") == 65536,
      "parseContentRangeStart failed for 65536-131071/131072"
    )
    expect(
      Qwen3ModelDownloader.parseContentRangeStart("bytes */456") == nil,
      "parseContentRangeStart should reject wildcard range"
    )

    let sampleJSON = """
    {"Code":200,"Success":true,"Message":"success","Data":{"Files":[
      {"Path":"config.json","Size":456,"Sha256":"59A798E628BF152B85DB67CC5441CBC704B140A2E61854E2052D879C1D051813"},
      {"Path":"model.safetensors","Size":1237580,"Sha256":"8367dac03e6c9ae0e20b71886655e9b9cdc459eac66625e8afd770573e43bc0b"}
    ]}}
    """
    let parsed = try! Qwen3ModelDownloader.parseModelScopeManifest(data: Data(sampleJSON.utf8))
    expect(parsed.count == 2, "expected 2 files in manifest")
    expect(
      parsed["config.json"]?.sha256 == "59a798e628bf152b85db67cc5441cbc704b140a2e61854e2052d879c1d051813",
      "sha256 should be normalized to lowercase"
    )
    expect(parsed["model.safetensors"]?.size == 1_237_580, "size mismatch in manifest")
  }

  private static func testPartRangeResume() async throws {
    let tempDir = try makeTempDir("resume")
    defer { try? FileManager.default.removeItem(at: tempDir) }

    let payload = Data((0..<131_072).map { UInt8(($0 &* 31 &+ 7) & 0xFF) })
    let sha = sha256Hex(payload)
    let repoId = "testorg/testrepo"
    let route = "/\(repoId)/resolve/main/weights.bin"

    let server = try LocalTestHTTPServer(files: [route: payload], mode: .rangeSupported)
    defer { server.stop() }

    let partURL = tempDir.appendingPathComponent("weights.bin.part")
    let half = 65_536
    try payload.prefix(half).write(to: partURL)

    let repo = Qwen3RepoSpec(
      repoId: repoId,
      label: "Test Model",
      destinationDirectory: tempDir,
      files: [Qwen3FileSpec(path: "weights.bin", expectedSize: Int64(payload.count), expectedSha256: sha)]
    )

    var lastProgress = 0.0
    try await Qwen3ModelDownloader.download(
      repos: [repo],
      sources: [.customHuggingFace(baseURL: server.baseURL)],
      config: Qwen3DownloaderConfig(idleTimeoutSeconds: 5, maxRetriesPerFile: 2, maxConcurrency: 2, retryBaseDelaySeconds: 0.1)
    ) { fraction, _ in
      lastProgress = fraction
    }

    expect(server.rangeHeaders.contains("bytes=65536-"), "expected Range: bytes=65536- header, got \(server.rangeHeaders)")
    let finalURL = tempDir.appendingPathComponent("weights.bin")
    expect(FileManager.default.fileExists(atPath: finalURL.path), "final file missing after resume")
    expect(!FileManager.default.fileExists(atPath: partURL.path), ".part file should be atomically renamed")
    expect(try Data(contentsOf: finalURL) == payload, "resumed file content mismatch")
    expect(lastProgress == 1.0, "progress should reach 1.0")
  }

  private static func testRestartWhenServerIgnoresRange() async throws {
    let tempDir = try makeTempDir("norange")
    defer { try? FileManager.default.removeItem(at: tempDir) }

    let payload = Data((0..<40_000).map { UInt8(($0 &* 17 &+ 3) & 0xFF) })
    let sha = sha256Hex(payload)
    let repoId = "testorg/norange"
    let route = "/\(repoId)/resolve/main/data.bin"

    let server = try LocalTestHTTPServer(files: [route: payload], mode: .ignoreRange)
    defer { server.stop() }

    let partURL = tempDir.appendingPathComponent("data.bin.part")
    try payload.prefix(10_000).write(to: partURL)

    let repo = Qwen3RepoSpec(
      repoId: repoId,
      label: "Test NoRange",
      destinationDirectory: tempDir,
      files: [Qwen3FileSpec(path: "data.bin", expectedSize: Int64(payload.count), expectedSha256: sha)]
    )

    try await Qwen3ModelDownloader.download(
      repos: [repo],
      sources: [.customHuggingFace(baseURL: server.baseURL)],
      config: Qwen3DownloaderConfig(idleTimeoutSeconds: 5, maxRetriesPerFile: 2, maxConcurrency: 1, retryBaseDelaySeconds: 0.1),
      progressHandler: nil
    )

    let finalURL = tempDir.appendingPathComponent("data.bin")
    expect(try Data(contentsOf: finalURL) == payload, "restarted file content mismatch")
    expect(!FileManager.default.fileExists(atPath: partURL.path), ".part file should be gone")
  }

  private static func testChecksumVerificationFailureAndFailover() async throws {
    let tempDir1 = try makeTempDir("badhash")
    let tempDir2 = try makeTempDir("failover")
    defer {
      try? FileManager.default.removeItem(at: tempDir1)
      try? FileManager.default.removeItem(at: tempDir2)
    }

    let payload = Data("hello qwen3 checksum verification test payload".utf8)
    let sha = sha256Hex(payload)
    let repoId = "testorg/hashrepo"
    let route = "/\(repoId)/resolve/main/config.json"

    let badServer = try LocalTestHTTPServer(files: [route: payload], mode: .corruptBody)
    let goodServer = try LocalTestHTTPServer(files: [route: payload], mode: .rangeSupported)
    defer {
      badServer.stop()
      goodServer.stop()
    }

    let config = Qwen3DownloaderConfig(
      idleTimeoutSeconds: 5,
      maxRetriesPerFile: 2,
      maxConcurrency: 1,
      retryBaseDelaySeconds: 0.05
    )

    // 1. Only bad source -> must fail with Verification failed prefix and leave no final/.part file.
    let badRepo = Qwen3RepoSpec(
      repoId: repoId,
      label: "Bad Hash",
      destinationDirectory: tempDir1,
      files: [Qwen3FileSpec(path: "config.json", expectedSize: Int64(payload.count), expectedSha256: sha)]
    )
    var caughtVerification = false
    do {
      try await Qwen3ModelDownloader.download(
        repos: [badRepo],
        sources: [.customHuggingFace(baseURL: badServer.baseURL)],
        config: config,
        progressHandler: nil
      )
    } catch let error as Qwen3DownloadError {
      let msg = error.localizedDescription
      expect(msg.hasPrefix(Qwen3DownloadErrorPrefix.verification), "expected verification prefix, got \(msg)")
      caughtVerification = true
    }
    expect(caughtVerification, "expected checksum verification error")
    expect(!FileManager.default.fileExists(atPath: tempDir1.appendingPathComponent("config.json").path), "corrupt file must not be moved to final path")
    expect(!FileManager.default.fileExists(atPath: tempDir1.appendingPathComponent("config.json.part").path), "corrupt .part must be removed")

    // 2. Bad source followed by good source -> must fail over and succeed.
    let failoverRepo = Qwen3RepoSpec(
      repoId: repoId,
      label: "Failover",
      destinationDirectory: tempDir2,
      files: [Qwen3FileSpec(path: "config.json", expectedSize: Int64(payload.count), expectedSha256: sha)]
    )
    try await Qwen3ModelDownloader.download(
      repos: [failoverRepo],
      sources: [
        .customHuggingFace(baseURL: badServer.baseURL),
        .customHuggingFace(baseURL: goodServer.baseURL),
      ],
      config: config,
      progressHandler: nil
    )
    expect(try Data(contentsOf: tempDir2.appendingPathComponent("config.json")) == payload, "failover file content mismatch")
  }

  private static func testSkipAlreadyVerifiedFiles() async throws {
    let tempDir = try makeTempDir("skip")
    defer { try? FileManager.default.removeItem(at: tempDir) }

    let payload = Data("already present and verified".utf8)
    let sha = sha256Hex(payload)
    let finalURL = tempDir.appendingPathComponent("vocab.json")
    try payload.write(to: finalURL)

    let repo = Qwen3RepoSpec(
      repoId: "testorg/skip",
      label: "Skip",
      destinationDirectory: tempDir,
      files: [Qwen3FileSpec(path: "vocab.json", expectedSize: Int64(payload.count), expectedSha256: sha)]
    )

    var reportedFraction = 0.0
    try await Qwen3ModelDownloader.download(
      repos: [repo],
      sources: [.customHuggingFace(baseURL: "http://127.0.0.1:9")],
      config: Qwen3DownloaderConfig(idleTimeoutSeconds: 2, maxRetriesPerFile: 1, maxConcurrency: 1, retryBaseDelaySeconds: 0.05)
    ) { fraction, _ in
      reportedFraction = fraction
    }
    expect(reportedFraction == 1.0, "expected skipped download to report 1.0")
  }

  private static func testIdleTimeout() async throws {
    let tempDir = try makeTempDir("timeout")
    defer { try? FileManager.default.removeItem(at: tempDir) }

    let repoId = "testorg/stall"
    let route = "/\(repoId)/resolve/main/slow.bin"
    let server = try LocalTestHTTPServer(files: [route: Data(repeating: 1, count: 1024)], mode: .stall)
    defer { server.stop() }

    let repo = Qwen3RepoSpec(
      repoId: repoId,
      label: "Timeout",
      destinationDirectory: tempDir,
      files: [Qwen3FileSpec(path: "slow.bin", expectedSize: 1024, expectedSha256: nil)]
    )

    var caughtTimeout = false
    do {
      try await Qwen3ModelDownloader.download(
        repos: [repo],
        sources: [.customHuggingFace(baseURL: server.baseURL)],
        config: Qwen3DownloaderConfig(idleTimeoutSeconds: 0.4, maxRetriesPerFile: 2, maxConcurrency: 1, retryBaseDelaySeconds: 0.05),
        progressHandler: nil
      )
    } catch let error as Qwen3DownloadError {
      let msg = error.localizedDescription
      expect(msg.hasPrefix(Qwen3DownloadErrorPrefix.timeout), "expected timeout prefix, got \(msg)")
      caughtTimeout = true
    }
    expect(caughtTimeout, "expected idle timeout error")
  }
}
