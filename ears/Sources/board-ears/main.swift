// board-ears: microphone -> Silero VAD -> Parakeet, printed as JSON lines.
// It only reports what it heard; the boardroom mod decides whose turn it is and when to submit.
import AVFoundation
import FluidAudio
import Foundation

let sampleRate = 16_000
let debug = ProcessInfo.processInfo.environment["BOARD_EARS_DEBUG"] == "1"

// Our JSON lines get the real stdout; anything the libraries print goes to stderr instead.
let events = FileHandle(fileDescriptor: dup(STDOUT_FILENO))
dup2(STDERR_FILENO, STDOUT_FILENO)

func emit(_ fields: [String: Any]) {
    guard var data = try? JSONSerialization.data(withJSONObject: fields) else { return }
    data.append(0x0A)
    events.write(data)
}

func fail(_ message: String) -> Never {
    emit(["event": "error", "message": message])
    FileHandle.standardError.write("board-ears: \(message)\n".data(using: .utf8)!)
    exit(1)
}

func nowMs() -> Int { Int(Date().timeIntervalSince1970 * 1000) }

func loadModels() async throws -> (VadManager, AsrManager) {
    let vad = try await VadManager()
    let models = try await AsrModels.downloadAndLoad(version: .v2)
    let asr = AsrManager()
    try await asr.loadModels(models)
    return (vad, asr)
}

func microphone() async -> AsyncStream<[Float]> {
    let granted = await AVCaptureDevice.requestAccess(for: .audio)
    if !granted { fail("microphone access denied: allow your terminal app in System Settings > Privacy > Microphone") }

    let engine = AVAudioEngine()
    let input = engine.inputNode
    let converter = AudioConverter()
    let (stream, continuation) = AsyncStream<[Float]>.makeStream()
    input.installTap(onBus: 0, bufferSize: 4096, format: input.outputFormat(forBus: 0)) { buffer, _ in
        if let samples = try? converter.resampleBuffer(buffer) { continuation.yield(samples) }
    }
    do { try engine.start() } catch { fail("could not start the microphone: \(error.localizedDescription)") }
    // Keep the engine alive for the life of the process.
    objc_setAssociatedObject(input, "engine", engine, .OBJC_ASSOCIATION_RETAIN)
    return stream
}

// Test input: a recording fed through the same path as the microphone, then silence to close it.
func recording(_ path: String) throws -> AsyncStream<[Float]> {
    let samples = try AudioConverter().resampleAudioFile(path: path)
    return AsyncStream { continuation in
        continuation.yield(samples + [Float](repeating: 0, count: sampleRate * 2))
        continuation.finish()
    }
}

func listen(vad: VadManager, asr: AsrManager, source: AsyncStream<[Float]>) async throws {
    let config = VadSegmentationConfig(minSilenceDuration: 0.6, maxSpeechDuration: 60)
    let pad = sampleRate / 10  // 100 ms either side of each segment
    let keep = sampleRate  // audio kept before speech starts

    var state = await vad.makeStreamState()
    var pending: [Float] = []
    var history: [Float] = []
    var historyStart = 0  // absolute sample index of history[0]
    var segmentStart: Int?
    var startedAt = 0

    var chunks = 0
    emit(["event": "ready"])
    for await samples in source {
        pending += samples
        while pending.count >= VadManager.chunkSize {
            let chunk = Array(pending.prefix(VadManager.chunkSize))
            pending.removeFirst(VadManager.chunkSize)
            history += chunk
            chunks += 1
            // A heartbeat, so the mod's read loop wakes even in silence (that is how it stops us).
            if chunks % 4 == 0 { emit(["event": "tick"]) }

            let result = try await vad.processStreamingChunk(chunk, state: state, config: config)
            state = result.state
            if debug {
                let rms = (chunk.reduce(0) { $0 + $1 * $1 } / Float(chunk.count)).squareRoot()
                FileHandle.standardError.write(String(format: "level %.4f  speech %.2f\n", rms, result.probability).data(using: .utf8)!)
            }

            if let event = result.event, event.isStart {
                segmentStart = max(event.sampleIndex - pad, historyStart)
                startedAt = nowMs()
                emit(["event": "speech_start", "at": startedAt])
            } else if let event = result.event, event.isEnd, let start = segmentStart {
                let from = start - historyStart
                let to = min(event.sampleIndex + pad - historyStart, history.count)
                if to > from {
                    var decoder = TdtDecoderState.make()
                    let began = Date()
                    let text = try await asr.transcribe(Array(history[from..<to]), decoderState: &decoder).text
                    emit([
                        "event": "segment", "text": text.trimmingCharacters(in: .whitespacesAndNewlines),
                        "startedAt": startedAt, "endedAt": nowMs(),
                        "transcribeMs": Int(Date().timeIntervalSince(began) * 1000),
                    ])
                }
                segmentStart = nil
            }

            if segmentStart == nil, history.count > keep {
                let drop = history.count - keep
                history.removeFirst(drop)
                historyStart += drop
            }
        }
    }
}

let arguments = CommandLine.arguments
let downloadOnly = arguments.contains("--download")
let file = arguments.firstIndex(of: "--file").flatMap { arguments.indices.contains($0 + 1) ? arguments[$0 + 1] : nil }
do {
    let (vad, asr) = try await loadModels()
    if downloadOnly {
        FileHandle.standardError.write("board-ears: models ready\n".data(using: .utf8)!)
        exit(0)
    }
    let source = if let file { try recording(file) } else { await microphone() }
    try await listen(vad: vad, asr: asr, source: source)
} catch {
    fail(error.localizedDescription)
}
