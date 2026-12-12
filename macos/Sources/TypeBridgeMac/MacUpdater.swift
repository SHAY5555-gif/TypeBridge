import Foundation
import AppKit
import CryptoKit
import Security

/// In-app updater for macOS: downloads the published DMG, verifies SHA-256 and the Apple code signature,
/// then a helper script swaps TypeBridge.app after this process quits and relaunches it.
enum MacUpdaterError: LocalizedError {
    case untrustedUrl
    case checksumMissing
    case checksumMismatch
    case mountFailed
    case signatureInvalid
    case notWritable

    var errorDescription: String? {
        switch self {
        case .untrustedUrl: return "UPDATE_URL_UNTRUSTED"
        case .checksumMissing: return "UPDATE_CHECKSUM_MISSING"
        case .checksumMismatch: return "UPDATE_CHECKSUM_MISMATCH"
        case .mountFailed: return "UPDATE_PACKAGE_INVALID"
        case .signatureInvalid: return "UPDATE_SIGNATURE_INVALID"
        case .notWritable: return "UPDATE_REQUIRES_ADMIN"
        }
    }
}

final class MacUpdateDownloader: NSObject, URLSessionDownloadDelegate {
    private let onProgress: (Double) -> Void
    private var continuation: CheckedContinuation<URL, Error>?
    private let destination: URL

    init(destination: URL, onProgress: @escaping (Double) -> Void) {
        self.destination = destination
        self.onProgress = onProgress
    }

    func download(from url: URL) async throws -> URL {
        try await withCheckedThrowingContinuation { cont in
            self.continuation = cont
            let config = URLSessionConfiguration.ephemeral
            config.timeoutIntervalForResource = 1800
            let session = URLSession(configuration: config, delegate: self, delegateQueue: nil)
            session.downloadTask(with: url).resume()
        }
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didWriteData bytesWritten: Int64, totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64) {
        guard totalBytesExpectedToWrite > 0 else { return }
        onProgress(min(0.95, Double(totalBytesWritten) / Double(totalBytesExpectedToWrite) * 0.95))
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
        do {
            if let http = downloadTask.response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
                throw NSError(domain: "TypeBridgeUpdate", code: http.statusCode, userInfo: [NSLocalizedDescriptionKey: "UPDATE_DOWNLOAD_HTTP_\(http.statusCode)"])
            }
            try? FileManager.default.removeItem(at: destination)
            try FileManager.default.moveItem(at: location, to: destination)
            continuation?.resume(returning: destination)
        } catch {
            continuation?.resume(throwing: error)
        }
        continuation = nil
        session.finishTasksAndInvalidate()
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        if let error = error {
            continuation?.resume(throwing: error)
            continuation = nil
            session.finishTasksAndInvalidate()
        }
    }
}

enum MacUpdater {
    static func isTrustedReleaseUrl(_ value: String) -> Bool {
        guard let url = URL(string: value), url.scheme == "https", let host = url.host?.lowercased() else { return false }
        return host == "github.com" || host.hasSuffix(".githubusercontent.com")
    }

    @discardableResult
    static func run(_ launchPath: String, _ args: [String]) -> Int32 {
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: launchPath)
        proc.arguments = args
        proc.standardOutput = FileHandle.nullDevice
        proc.standardError = FileHandle.nullDevice
        do { try proc.run() } catch { return -1 }
        proc.waitUntilExit()
        return proc.terminationStatus
    }

    static let releaseIdentifier = "app.typebridge.macos"
    static let developerRequirement = #"identifier "app.typebridge.macos" and anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and notarized"#

    static func verifiedTeam(of app: URL, matching expected: String? = nil) -> String? {
        guard Bundle(url: app)?.bundleIdentifier == releaseIdentifier,
              run("/usr/bin/codesign", ["--verify", "--deep", "--strict", app.path]) == 0,
              run("/usr/bin/codesign", ["--verify", "-R=" + developerRequirement, app.path]) == 0,
              run("/usr/sbin/spctl", ["--assess", "--type", "execute", app.path]) == 0 else { return nil }

        var code: SecStaticCode?
        var info: CFDictionary?
        guard SecStaticCodeCreateWithPath(app as CFURL, [], &code) == errSecSuccess, let code,
              SecCodeCopySigningInformation(code, SecCSFlags(rawValue: kSecCSSigningInformation), &info) == errSecSuccess,
              let team = (info as? [String: Any])?[kSecCodeInfoTeamIdentifier as String] as? String,
              team.range(of: "^[A-Z0-9]{10}$", options: .regularExpression) != nil,
              expected == nil || team == expected else { return nil }
        // Require the matching team on every architecture, including universal updates.
        let requirement = developerRequirement + " and certificate leaf[subject.OU] = \"" + team + "\""
        return run("/usr/bin/codesign", ["--verify", "--all-architectures", "-R=" + requirement, app.path]) == 0 ? team : nil
    }

    static func destinationAppURL() -> URL {
        let current = Bundle.main.bundleURL
        if current.pathExtension == "app" { return current }
        return URL(fileURLWithPath: "/Applications/TypeBridge.app")
    }

    /// Downloads and verifies the update, prepares the swap script and returns its path.
    static func prepare(urlString: String, sha256: String, progress: @escaping (Double) -> Void) async throws -> URL {
        guard isTrustedReleaseUrl(urlString), let url = URL(string: urlString) else { throw MacUpdaterError.untrustedUrl }
        let expected = sha256.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard expected.count == 64 else { throw MacUpdaterError.checksumMissing }

        let dest = destinationAppURL()
        guard let installedTeam = verifiedTeam(of: dest) else { throw MacUpdaterError.signatureInvalid }
        let parent = dest.deletingLastPathComponent()
        guard FileManager.default.isWritableFile(atPath: parent.path) else { throw MacUpdaterError.notWritable }

        let work = FileManager.default.temporaryDirectory.appendingPathComponent("typebridge-update-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: work, withIntermediateDirectories: true)
        let dmg = work.appendingPathComponent("TypeBridge.dmg")
        let downloader = MacUpdateDownloader(destination: dmg, onProgress: progress)
        _ = try await downloader.download(from: url)

        let data = try Data(contentsOf: dmg, options: .mappedIfSafe)
        let actual = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        guard actual == expected else {
            try? FileManager.default.removeItem(at: work)
            throw MacUpdaterError.checksumMismatch
        }

        guard run("/usr/sbin/spctl", ["--assess", "--type", "open", "--context", "context:primary-signature", dmg.path]) == 0 else {
            try? FileManager.default.removeItem(at: work)
            throw MacUpdaterError.signatureInvalid
        }
        let mount = work.appendingPathComponent("mnt")
        try FileManager.default.createDirectory(at: mount, withIntermediateDirectories: true)
        guard run("/usr/bin/hdiutil", ["attach", dmg.path, "-mountpoint", mount.path, "-nobrowse", "-readonly", "-quiet"]) == 0 else {
            try? FileManager.default.removeItem(at: work)
            throw MacUpdaterError.mountFailed
        }
        let sourceApp = mount.appendingPathComponent("TypeBridge.app")
        guard verifiedTeam(of: sourceApp, matching: installedTeam) != nil else {
            run("/usr/bin/hdiutil", ["detach", mount.path, "-quiet"])
            try? FileManager.default.removeItem(at: work)
            throw MacUpdaterError.signatureInvalid
        }
        progress(1.0)

        func q(_ s: String) -> String { "'" + s.replacingOccurrences(of: "'", with: "'\\''") + "'" }
        let pid = ProcessInfo.processInfo.processIdentifier
        let teamRequirement = developerRequirement + " and certificate leaf[subject.OU] = \"" + installedTeam + "\""
        let script = """
        #!/bin/bash
        set -eu
        APP_PID=\(pid)
        DEST=\(q(dest.path))
        SRC=\(q(sourceApp.path))
        MNT=\(q(mount.path))
        WORK=\(q(work.path))
        REQUIREMENT=\(q(teamRequirement))
        STAGE="$(mktemp -d "$(dirname "$DEST")/.typebridge-update.XXXXXXXX")"
        cleanup() {
          hdiutil detach "$MNT" -quiet >/dev/null 2>&1 || true
          if [[ ! -e "$STAGE/previous.app" ]]; then rm -rf "$STAGE"; fi
          rm -rf "$WORK"
        }
        trap cleanup EXIT
        ditto "$SRC" "$STAGE/TypeBridge.app"
        /usr/bin/codesign --verify --deep --strict "$STAGE/TypeBridge.app"
        /usr/bin/codesign --verify --all-architectures "-R=$REQUIREMENT" "$STAGE/TypeBridge.app"
        /usr/sbin/spctl --assess --type execute "$STAGE/TypeBridge.app"
        for i in $(seq 1 150); do kill -0 "$APP_PID" 2>/dev/null || break; sleep 0.2; done
        kill -9 "$APP_PID" 2>/dev/null || true
        pkill -9 -f "TypeBridge.app/Contents/Resources/app/runtime/node" 2>/dev/null || true
        mv "$DEST" "$STAGE/previous.app"
        if ! mv "$STAGE/TypeBridge.app" "$DEST"; then
          mv "$STAGE/previous.app" "$DEST"
          exit 1
        fi
        rm -rf "$STAGE/previous.app"
        open "$DEST"
        """
        let scriptURL = work.appendingPathComponent("apply-update.sh")
        try script.write(to: scriptURL, atomically: true, encoding: .utf8)
        return scriptURL
    }

    static func launchSwap(scriptURL: URL) throws {
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/bin/bash")
        proc.arguments = [scriptURL.path]
        proc.standardOutput = FileHandle.nullDevice
        proc.standardError = FileHandle.nullDevice
        try proc.run()
    }
}
