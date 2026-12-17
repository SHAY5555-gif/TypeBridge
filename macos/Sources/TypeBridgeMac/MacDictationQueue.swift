import Foundation

/// Reserve in stop order on the main actor. Network work can overlap, but a result
/// (including a failure) is only returned when it owns the next delivery turn.
@MainActor
final class MacDictationQueue {
    final class Job {
        fileprivate var delivery: CheckedContinuation<Void, Never>?
        fileprivate init() {}
    }

    private var jobs: [Job] = []
    private var running = 0
    private var waiting: [CheckedContinuation<Void, Never>] = []
    var count: Int { jobs.count }

    nonisolated init() {}

    func reserve() -> Job {
        let job = Job()
        jobs.append(job)
        return job
    }

    func recognize<T>(_ job: Job, _ work: @MainActor () async throws -> T) async throws -> T {
        if running == 2 {
            await withCheckedContinuation { waiting.append($0) }
        } else {
            running += 1
        }
        let result: Result<T, Error>
        do {
            try Task.checkCancellation()
            result = .success(try await work())
        } catch {
            result = .failure(error)
        }
        // Free the recognizer before waiting for an earlier paste or its receipt.
        if waiting.isEmpty { running -= 1 }
        else { waiting.removeFirst().resume() }
        if jobs.first !== job {
            await withCheckedContinuation { job.delivery = $0 }
        }
        try Task.checkCancellation()
        return try result.get()
    }

    func complete(_ job: Job) {
        precondition(jobs.first === job)
        jobs.removeFirst()
        jobs.first?.delivery?.resume()
        jobs.first?.delivery = nil
    }
}

/// The audio callback captures the buffer belonging to its own recording.
/// If any bytes were dropped or arrived late the saved WAV is authoritative.
final class MacLiveBuffer: @unchecked Sendable {
    private let lock = NSLock()
    private var pending = Data()
    private var received: Int64 = 0
    private var sealed = false
    private var lost = false
    private let limit: Int

    init(limit: Int = 8 * 1024 * 1024) { self.limit = limit }

    func append(_ chunk: Data) {
        lock.lock()
        defer { lock.unlock() }
        guard !sealed, !lost else { return }
        guard chunk.count <= limit - pending.count else {
            lost = true
            pending = Data()
            return
        }
        pending.append(chunk)
        received += Int64(chunk.count)
    }

    func drain() -> Data? {
        lock.lock()
        defer { lock.unlock() }
        guard !lost, !sealed else { return nil }
        defer { pending = Data() }
        return pending
    }

    func seal(expectedBytes: Int64) -> Data? {
        lock.lock()
        defer { lock.unlock() }
        guard !sealed else { return nil }
        sealed = true
        defer { pending = Data() }
        guard !lost, received == expectedBytes, received > 0 else { return nil }
        return pending
    }
}
