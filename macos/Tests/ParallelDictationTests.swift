import Foundation

@main
struct ParallelDictationTests {
    enum TestError: Error { case rejected }

    @MainActor
    final class Gate {
        private var pending: CheckedContinuation<Void, Never>?
        var waiting: Bool { pending != nil }
        func wait() async { await withCheckedContinuation { pending = $0 } }
        func open() { pending?.resume(); pending = nil }
    }

    @MainActor
    static func until(_ predicate: () -> Bool) async {
        let deadline = Date().addingTimeInterval(5)
        while !predicate() {
            precondition(Date() < deadline, "timed out waiting for a dictation")
            await Task.yield()
        }
    }

    @MainActor
    static func main() async {
        let queue = MacDictationQueue()
        let gates = [Gate(), Gate(), Gate()]
        var deliveries = [Int]()
        let tasks = (0..<3).map { index in
            let job = queue.reserve()
            return Task { @MainActor in
                defer { queue.complete(job) }
                do {
                    let value = try await queue.recognize(job) {
                        await gates[index].wait()
                        if index == 1 { throw TestError.rejected }
                        return index
                    }
                    deliveries.append(value)
                } catch TestError.rejected {
                    deliveries.append(-1)
                } catch { preconditionFailure("unexpected error") }
            }
        }
        await until { gates[0].waiting && gates[1].waiting }
        precondition(queue.count == 3 && !gates[2].waiting)
        gates[1].open()
        await until { gates[2].waiting }
        precondition(deliveries.isEmpty)
        gates[2].open()
        gates[0].open()
        for task in tasks { await task.value }
        precondition(deliveries == [0, -1, 2] && queue.count == 0)

        let slow = Gate()
        let first = queue.reserve()
        let a = Task { @MainActor in
            defer { queue.complete(first) }
            let result = try await queue.recognize(first) { await slow.wait(); return 3 }
            deliveries.append(result)
        }
        await until { slow.waiting }
        let second = queue.reserve()
        var recognized = false
        let b = Task { @MainActor in
            defer { queue.complete(second) }
            let result = try await queue.recognize(second) { recognized = true; return 4 }
            deliveries.append(result)
        }
        await until { recognized }
        precondition(queue.count == 2 && deliveries.last == 2)
        slow.open()
        _ = try? await a.value
        _ = try? await b.value
        precondition(deliveries == [0, -1, 2, 3, 4] && queue.count == 0)

        let aBuffer = MacLiveBuffer(limit: 4)
        let bBuffer = MacLiveBuffer(limit: 4)
        aBuffer.append(Data([1, 2]))
        precondition(aBuffer.drain() == Data([1, 2]))
        aBuffer.append(Data([3, 4]))
        precondition(aBuffer.seal(expectedBytes: 4) == Data([3, 4]))
        bBuffer.append(Data([5, 6]))
        aBuffer.append(Data([7, 8]))
        precondition(aBuffer.drain() == nil && bBuffer.seal(expectedBytes: 2) == Data([5, 6]))
        let overflow = MacLiveBuffer(limit: 2)
        overflow.append(Data([1, 2, 3, 4]))
        precondition(overflow.seal(expectedBytes: 4) == nil)
        let gap = MacLiveBuffer()
        gap.append(Data([1, 2]))
        precondition(gap.seal(expectedBytes: 4) == nil)
        print("PASS: parallel dictation, ordering, failure recovery and isolated live audio")
    }
}
