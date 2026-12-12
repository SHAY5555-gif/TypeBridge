import Foundation
import AVFoundation

public struct RecordedMacClip {
    public let recordingId: String
    public let wavFilePath: String
    public let durationSec: Double
    public let totalWavBytes: Int64
    public let peakRms: Double
    public let hasVoice: Bool
    /// Input format of the engine that produced the audio, for the event log.
    public let inputFormat: String
    /// Loudest raw input sample before downmix and boost (0 means digital silence).
    public let rawPeak: Double
    /// True when the recording switched to voice processing after hearing only silence.
    public let usedVoiceProcessing: Bool
}

/// Raw call-mode microphone audio arrives without the system's input gain: during a
/// call on a MacBook Air speech peaked near 0.007 against 0.2 to 0.8 normally, so the
/// level bars stayed flat and the transcription input was very quiet. This peak
/// limiter raises it by up to `maxGain` and lowers the gain instantly whenever a
/// buffer would otherwise clip, so a loud source is never distorted.
public final class CallInputBooster {
    public static let maxGain: Float = 20
    public static let ceiling: Float = 0.9
    private static let releasePerBuffer: Float = 1.02
    public private(set) var gain: Float = CallInputBooster.maxGain

    public init() {}

    public func apply(_ buffer: AVAudioPCMBuffer) {
        guard let data = buffer.floatChannelData?[0] else { return }
        let frames = Int(buffer.frameLength)
        var peak: Float = 0
        for i in 0..<frames { peak = max(peak, abs(data[i])) }
        if peak > 0 && peak * gain > Self.ceiling {
            gain = max(1, Self.ceiling / peak)
        }
        for i in 0..<frames { data[i] *= gain }
        gain = min(Self.maxGain, gain * Self.releasePerBuffer)
    }
}

public final class MacAudioRecorder {
    public static let barCount = 14
    public static let sampleRate: Double = 16_000

    public var onAudioLevel: ((Double, [Double], TimeInterval) -> Void)?
    public var onRecordingPcmChunk: ((Data) -> Void)?

    private let lock = NSLock()
    private var engine: AVAudioEngine?
    private var converter: AVAudioConverter?
    private var monoFormat: AVAudioFormat?
    private var booster: CallInputBooster?
    private var fileHandle: FileHandle?
    private var activeRecordingId: String = ""
    private var activeWavPath: String = ""
    private var totalPcmBytes: Int64 = 0
    private var peakRms: Double = 0
    private var hasVoice: Bool = false
    private var startedAt: Date = Date()
    private var lastHeaderFlushAt: Date = Date()
    private var isRecordingActive = false
    private var engineGeneration = 0
    private var inputFormatSummary = ""
    private var rawPeak: Float = 0
    private var rawFramesSeen: Int = 0
    private var silenceFallbackDone = false
    private var usedVoiceProcessing = false
    private var targetFormat: AVAudioFormat?

    /// Raw input that stays at exact zero this long is treated as silenced by another
    /// app's voice processing, and the recording switches to its own voice processing.
    public static let silenceFallbackSeconds: Double = 0.6

    public init() {}

    public static func listInputMicrophones() -> [(deviceId: Int, name: String)] {
        let discovery = AVCaptureDevice.DiscoverySession(
            deviceTypes: [.builtInMicrophone],
            mediaType: .audio,
            position: .unspecified
        )
        var list: [(Int, String)] = [(-1, "מיקרופון ברירת מחדל של ה-Mac")]
        for (idx, dev) in discovery.devices.enumerated() {
            list.append((idx, dev.localizedName))
        }
        return list
    }

    public static func hasAnyInputDevice() -> Bool {
        return AVCaptureDevice.default(for: .audio) != nil
    }

    public static func computeWaveformBars(_ rms: Double) -> [Double] {
        let clamped = max(0.0, min(1.0, rms))
        if clamped < 0.008 {
            return Array(repeating: 3.0, count: barCount)
        }
        let normalized = min(1.0, pow(clamped * 4.2, 0.72))
        let profile: [Double] = [0.34, 0.50, 0.68, 0.84, 0.96, 1.0, 0.92, 0.98, 0.88, 0.76, 0.62, 0.48, 0.38, 0.30]
        return profile.map { weight in
            max(3.0, min(24.0, 3.0 + normalized * 21.0 * weight))
        }
    }

    public static func writeWavHeader(to handle: FileHandle, pcmBytes: Int64, sampleRate: UInt32 = 16_000) {
        let boundedData = UInt32(clamping: max(0, pcmBytes))
        let riffSize = boundedData &+ 36
        let byteRate = sampleRate * 2
        var header = Data(capacity: 44)
        header.append(contentsOf: [0x52, 0x49, 0x46, 0x46]) // RIFF
        header.append(uint32LE(riffSize))
        header.append(contentsOf: [0x57, 0x41, 0x56, 0x45]) // WAVE
        header.append(contentsOf: [0x66, 0x6D, 0x74, 0x20]) // "fmt " chunk
        header.append(uint32LE(16))
        header.append(uint16LE(1)) // PCM
        header.append(uint16LE(1)) // Mono
        header.append(uint32LE(sampleRate))
        header.append(uint32LE(byteRate))
        header.append(uint16LE(2)) // BlockAlign
        header.append(uint16LE(16)) // BitsPerSample
        header.append(contentsOf: [0x64, 0x61, 0x74, 0x61]) // data
        header.append(uint32LE(boundedData))

        try? handle.seek(toOffset: 0)
        try? handle.write(contentsOf: header)
    }

    public static func buildSyntheticVoiceWav(durationMs: Int) -> Data {
        let totalSamples = max(160, (durationMs * 16_000) / 1000)
        let pcmBytes = totalSamples * 2
        var data = Data(capacity: 44 + pcmBytes)
        data.append(contentsOf: [0x52, 0x49, 0x46, 0x46])
        data.append(uint32LE(UInt32(pcmBytes + 36)))
        data.append(contentsOf: [0x57, 0x41, 0x56, 0x45])
        data.append(contentsOf: [0x66, 0x6D, 0x74, 0x20])
        data.append(uint32LE(16))
        data.append(uint16LE(1))
        data.append(uint16LE(1))
        data.append(uint32LE(16_000))
        data.append(uint32LE(32_000))
        data.append(uint16LE(2))
        data.append(uint16LE(16))
        data.append(contentsOf: [0x64, 0x61, 0x74, 0x61])
        data.append(uint32LE(UInt32(pcmBytes)))
        for i in 0..<totalSamples {
            let sample = Int16(sin(Double(i) * 2.0 * .pi * 220.0 / 16_000.0) * 9000.0)
            let bits = UInt16(bitPattern: sample)
            data.append(UInt8(bits & 0xff))
            data.append(UInt8((bits >> 8) & 0xff))
        }
        return data
    }

    /// While a call app (Zoom, Meet, FaceTime) runs voice processing on the built-in
    /// microphone, macOS hands other apps the raw multi-channel array (3 channels on a
    /// MacBook Air) with a discrete layout. AVAudioConverter cannot derive a mono downmix
    /// for that layout and writes exact zeros while reporting success, so recordings made
    /// during a call were silent. Multi-channel input is therefore averaged to mono here
    /// before sample-rate conversion; one-channel input keeps the original path.
    /// Three or more channels means the raw built-in array, which also gets a booster.
    public static func makeCapturePipeline(
        inputFormat: AVAudioFormat,
        targetFormat: AVAudioFormat
    ) -> (converter: AVAudioConverter, monoFormat: AVAudioFormat?, booster: CallInputBooster?)? {
        if inputFormat.channelCount <= 1 {
            guard let conv = AVAudioConverter(from: inputFormat, to: targetFormat) else { return nil }
            return (conv, nil, nil)
        }
        if inputFormat.commonFormat == .pcmFormatFloat32,
           let mono = AVAudioFormat(
               commonFormat: .pcmFormatFloat32,
               sampleRate: inputFormat.sampleRate,
               channels: 1,
               interleaved: false
           ),
           let conv = AVAudioConverter(from: mono, to: targetFormat) {
            return (conv, mono, inputFormat.channelCount >= 3 ? CallInputBooster() : nil)
        }
        // Non-float multi-channel input: take the first channel explicitly instead of
        // relying on the converter's implicit (and possibly silent) downmix.
        guard let conv = AVAudioConverter(from: inputFormat, to: targetFormat) else { return nil }
        conv.channelMap = [0]
        return (conv, nil, nil)
    }

    static func downmixToMono(_ input: AVAudioPCMBuffer, monoFormat: AVAudioFormat) -> AVAudioPCMBuffer? {
        let frames = Int(input.frameLength)
        let channels = Int(input.format.channelCount)
        guard channels > 0,
              let source = input.floatChannelData,
              let mono = AVAudioPCMBuffer(pcmFormat: monoFormat, frameCapacity: AVAudioFrameCount(max(1, frames))),
              let dest = mono.floatChannelData?[0] else {
            return nil
        }
        mono.frameLength = AVAudioFrameCount(frames)
        let scale = 1.0 / Float(channels)
        if input.format.isInterleaved {
            let data = source[0]
            for i in 0..<frames {
                var sum: Float = 0
                for c in 0..<channels { sum += data[i * channels + c] }
                dest[i] = sum * scale
            }
        } else {
            for i in 0..<frames {
                var sum: Float = 0
                for c in 0..<channels { sum += source[c][i] }
                dest[i] = sum * scale
            }
        }
        return mono
    }

    public static func convertCaptureBuffer(
        _ inputBuffer: AVAudioPCMBuffer,
        converter: AVAudioConverter,
        monoFormat: AVAudioFormat?,
        booster: CallInputBooster? = nil,
        targetFormat: AVAudioFormat
    ) -> AVAudioPCMBuffer? {
        let source: AVAudioPCMBuffer
        if let mono = monoFormat {
            guard let mixed = downmixToMono(inputBuffer, monoFormat: mono) else { return nil }
            booster?.apply(mixed)
            source = mixed
        } else {
            source = inputBuffer
        }

        let ratio = targetFormat.sampleRate / source.format.sampleRate
        let outCapacity = AVAudioFrameCount(max(64, Int(ceil(Double(source.frameLength) * ratio)) + 32))
        guard let outBuffer = AVAudioPCMBuffer(pcmFormat: targetFormat, frameCapacity: outCapacity) else {
            return nil
        }

        var provided = false
        var convError: NSError?
        let status = converter.convert(to: outBuffer, error: &convError) { _, outStatus in
            if provided {
                outStatus.pointee = .noDataNow
                return nil
            }
            provided = true
            outStatus.pointee = .haveData
            return source
        }
        guard status != .error, convError == nil, outBuffer.frameLength > 0 else { return nil }
        return outBuffer
    }

    public func startRecording(wavPath: String, recordingId: String) throws {
        lock.lock()
        defer { lock.unlock() }

        if isRecordingActive {
            _ = stopRecordingLocked()
        }

        guard Self.hasAnyInputDevice() else {
            throw NSError(domain: "TypeBridgeAudio", code: 1, userInfo: [NSLocalizedDescriptionKey: "NO_MICROPHONE_FOUND"])
        }

        let url = URL(fileURLWithPath: wavPath)
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        FileManager.default.createFile(atPath: wavPath, contents: nil)
        let handle = try FileHandle(forUpdating: url)
        Self.writeWavHeader(to: handle, pcmBytes: 0)
        _ = try handle.seekToEnd()

        guard let target = AVAudioFormat(
            commonFormat: .pcmFormatInt16,
            sampleRate: Self.sampleRate,
            channels: 1,
            interleaved: true
        ) else {
            try? handle.close()
            throw NSError(domain: "TypeBridgeAudio", code: 3, userInfo: [NSLocalizedDescriptionKey: "MIC_FORMAT_UNSUPPORTED"])
        }

        self.targetFormat = target
        self.fileHandle = handle
        self.activeRecordingId = recordingId
        self.activeWavPath = wavPath
        self.totalPcmBytes = 0
        self.peakRms = 0
        self.hasVoice = false
        self.rawPeak = 0
        self.rawFramesSeen = 0
        self.silenceFallbackDone = false
        self.usedVoiceProcessing = false
        self.startedAt = Date()
        self.lastHeaderFlushAt = Date()
        self.isRecordingActive = true

        do {
            try startEngineLocked(voiceProcessing: false)
        } catch {
            try? handle.close()
            self.fileHandle = nil
            self.targetFormat = nil
            self.isRecordingActive = false
            throw error
        }
    }

    public static func describe(_ format: AVAudioFormat) -> String {
        let kind: String
        switch format.commonFormat {
        case .pcmFormatFloat32: kind = "f32"
        case .pcmFormatFloat64: kind = "f64"
        case .pcmFormatInt16: kind = "i16"
        case .pcmFormatInt32: kind = "i32"
        default: kind = "other"
        }
        let layout = format.channelLayout.map { String($0.layoutTag) } ?? "none"
        return "\(format.channelCount)ch/\(Int(format.sampleRate))Hz/\(kind)/\(format.isInterleaved ? "il" : "ni")/layout=\(layout)"
    }

    /// Builds and starts a fresh engine for the active recording. Must hold `lock`.
    private func startEngineLocked(voiceProcessing: Bool) throws {
        guard let target = targetFormat else { return }
        engineGeneration += 1
        let generation = engineGeneration

        let audioEngine = AVAudioEngine()
        let inputNode = audioEngine.inputNode
        if voiceProcessing {
            try inputNode.setVoiceProcessingEnabled(true)
            if #available(macOS 14.0, *) {
                inputNode.voiceProcessingOtherAudioDuckingConfiguration =
                    AVAudioVoiceProcessingOtherAudioDuckingConfiguration(enableAdvancedDucking: false, duckingLevel: .min)
            }
        }
        let hwFormat = inputNode.outputFormat(forBus: 0)
        guard hwFormat.sampleRate > 0 && hwFormat.channelCount > 0 else {
            throw NSError(domain: "TypeBridgeAudio", code: 2, userInfo: [NSLocalizedDescriptionKey: "NO_MICROPHONE_FOUND"])
        }
        guard let pipeline = Self.makeCapturePipeline(inputFormat: hwFormat, targetFormat: target) else {
            throw NSError(domain: "TypeBridgeAudio", code: 3, userInfo: [NSLocalizedDescriptionKey: "MIC_FORMAT_UNSUPPORTED"])
        }

        self.engine = audioEngine
        self.converter = pipeline.converter
        self.monoFormat = pipeline.monoFormat
        // Voice processing applies its own gain; the booster is only for the raw array.
        self.booster = voiceProcessing ? nil : pipeline.booster
        self.inputFormatSummary = (voiceProcessing ? "vp:" : "") + Self.describe(hwFormat)

        inputNode.installTap(onBus: 0, bufferSize: 2048, format: hwFormat) { [weak self] buffer, _ in
            self?.handleInputBuffer(buffer, generation: generation)
        }

        audioEngine.prepare()
        do {
            try audioEngine.start()
        } catch {
            inputNode.removeTap(onBus: 0)
            self.engine = nil
            self.converter = nil
            self.monoFormat = nil
            self.booster = nil
            throw NSError(domain: "TypeBridgeAudio", code: 4, userInfo: [NSLocalizedDescriptionKey: "MIC_START_FAILED"])
        }
    }

    /// Called off the audio thread when the raw input has been exact zeros since the start.
    private func switchToVoiceProcessing(generation: Int) {
        lock.lock()
        defer { lock.unlock() }
        guard isRecordingActive, generation == engineGeneration, !usedVoiceProcessing else { return }
        if let eng = engine {
            eng.inputNode.removeTap(onBus: 0)
            eng.stop()
        }
        engine = nil
        do {
            try startEngineLocked(voiceProcessing: true)
            usedVoiceProcessing = true
        } catch {
            // Fall back to the plain engine so the recording keeps running.
            try? startEngineLocked(voiceProcessing: false)
        }
    }

    public func stopRecording() -> RecordedMacClip {
        lock.lock()
        defer { lock.unlock() }
        return stopRecordingLocked()
    }

    private func stopRecordingLocked() -> RecordedMacClip {
        if let eng = engine {
            eng.inputNode.removeTap(onBus: 0)
            eng.stop()
        }
        engine = nil
        converter = nil
        monoFormat = nil
        booster = nil
        targetFormat = nil
        engineGeneration += 1
        isRecordingActive = false

        let duration = max(0, Date().timeIntervalSince(startedAt))
        if let handle = fileHandle {
            Self.writeWavHeader(to: handle, pcmBytes: totalPcmBytes)
            try? handle.synchronize()
            try? handle.close()
        }
        fileHandle = nil

        return RecordedMacClip(
            recordingId: activeRecordingId,
            wavFilePath: activeWavPath,
            durationSec: duration,
            totalWavBytes: totalPcmBytes + 44,
            peakRms: peakRms,
            hasVoice: hasVoice,
            inputFormat: inputFormatSummary,
            rawPeak: Double(rawPeak),
            usedVoiceProcessing: usedVoiceProcessing
        )
    }

    private func handleInputBuffer(_ inputBuffer: AVAudioPCMBuffer, generation: Int) {
        lock.lock()
        guard isRecordingActive, generation == engineGeneration,
              let conv = converter, let handle = fileHandle, let targetFormat = targetFormat else {
            lock.unlock()
            return
        }

        let bufferPeak = Self.rawPeak(of: inputBuffer)
        if bufferPeak > rawPeak { rawPeak = bufferPeak }
        rawFramesSeen += Int(inputBuffer.frameLength)
        if !silenceFallbackDone, rawPeak == 0,
           Double(rawFramesSeen) >= inputBuffer.format.sampleRate * Self.silenceFallbackSeconds {
            silenceFallbackDone = true
            DispatchQueue.global(qos: .userInitiated).async { [weak self] in
                self?.switchToVoiceProcessing(generation: generation)
            }
        }

        guard let outBuffer = Self.convertCaptureBuffer(inputBuffer, converter: conv, monoFormat: monoFormat, booster: booster, targetFormat: targetFormat),
              let int16Ptr = outBuffer.int16ChannelData?[0] else {
            lock.unlock()
            return
        }

        let frameCount = Int(outBuffer.frameLength)
        let byteCount = frameCount * 2
        let pcmData = Data(bytes: int16Ptr, count: byteCount)

        var sumSquares: Double = 0
        for i in 0..<frameCount {
            let norm = Double(int16Ptr[i]) / 32768.0
            sumSquares += norm * norm
        }
        let rms = sqrt(sumSquares / Double(max(1, frameCount)))
        if rms > peakRms { peakRms = rms }
        if rms >= 0.025 { hasVoice = true }

        _ = try? handle.seekToEnd()
        try? handle.write(contentsOf: pcmData)
        totalPcmBytes += Int64(byteCount)

        let now = Date()
        if now.timeIntervalSince(lastHeaderFlushAt) >= 1.5 {
            Self.writeWavHeader(to: handle, pcmBytes: totalPcmBytes)
            _ = try? handle.seekToEnd()
            lastHeaderFlushAt = now
        }
        let elapsed = now.timeIntervalSince(startedAt)
        let levelCb = onAudioLevel
        let chunkCb = onRecordingPcmChunk
        lock.unlock()

        let bars = Self.computeWaveformBars(rms)
        chunkCb?(pcmData)
        levelCb?(rms, bars, elapsed)
    }

    static func rawPeak(of buffer: AVAudioPCMBuffer) -> Float {
        let frames = Int(buffer.frameLength)
        let channels = Int(buffer.format.channelCount)
        let perChannel = buffer.format.isInterleaved ? frames * channels : frames
        let channelBuffers = buffer.format.isInterleaved ? 1 : channels
        var peak: Float = 0
        if let f = buffer.floatChannelData {
            for c in 0..<channelBuffers { for i in 0..<perChannel { peak = max(peak, abs(f[c][i])) } }
        } else if let p = buffer.int16ChannelData {
            for c in 0..<channelBuffers { for i in 0..<perChannel { peak = max(peak, abs(Float(p[c][i]) / 32768)) } }
        } else if let p = buffer.int32ChannelData {
            for c in 0..<channelBuffers { for i in 0..<perChannel { peak = max(peak, abs(Float(p[c][i]) / 2147483648)) } }
        } else {
            return 1 // Unknown sample type: never treat as silence.
        }
        return peak
    }

    private static func uint16LE(_ value: UInt16) -> Data {
        var le = value.littleEndian
        return Data(bytes: &le, count: 2)
    }

    private static func uint32LE(_ value: UInt32) -> Data {
        var le = value.littleEndian
        return Data(bytes: &le, count: 4)
    }
}
