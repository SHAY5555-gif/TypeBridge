import SwiftUI

enum StudioPalette {
    private static func adaptive(_ light: UInt32, _ dark: UInt32) -> Color {
        Color(uiColor: UIColor { traits in
            let rgb = traits.userInterfaceStyle == .dark ? dark : light
            return UIColor(red: CGFloat(rgb >> 16) / 255,
                           green: CGFloat(rgb >> 8 & 255) / 255,
                           blue: CGFloat(rgb & 255) / 255, alpha: 1)
        })
    }

    static let canvas = adaptive(0xF4F6FC, 0x0E1123)
    static let top = adaptive(0xFCFCFF, 0x141B39)
    static let card = adaptive(0xFFFFFF, 0x1B2035)
    static let text = adaptive(0x10162F, 0xF7F8FF)
    static let muted = adaptive(0x536080, 0xB9C3DE)
    static let accent = adaptive(0x2834DE, 0xB4C0FF)
    static let tint = adaptive(0xE9EDFF, 0x293359)
    static let line = adaptive(0xE6EAF5, 0x323953)
    static let violet = adaptive(0x7138D6, 0xC8A7FF)
    static let amber = adaptive(0xB65113, 0xFFBF8E)
}

struct StudioIcon: View {
    let name: String
    let size: CGFloat

    init(_ name: String, size: CGFloat = 20) {
        self.name = name
        self.size = size
    }

    var body: some View {
        Image("tb-" + name)
            .renderingMode(.template)
            .resizable().scaledToFit()
            .frame(width: size, height: size)
            .accessibilityHidden(true)
    }
}

struct StudioBadge: View {
    let name: String
    var color = StudioPalette.accent
    var body: some View {
        StudioIcon(name)
            .foregroundStyle(color)
            .frame(width: 35, height: 35)
            .background(color.opacity(0.11), in: RoundedRectangle(cornerRadius: 11))
    }
}

extension View {
    func studioCard(inset: CGFloat = 18) -> some View {
        let shape = RoundedRectangle(cornerRadius: 23, style: .continuous)
        return padding(inset)
            .background(StudioPalette.card, in: shape)
            .overlay(shape.stroke(StudioPalette.line, lineWidth: 0.8))
            .shadow(color: .black.opacity(0.045), radius: 9, y: 4)
    }

    func studioChip(active: Bool = false) -> some View {
        font(.subheadline.weight(.semibold))
            .foregroundStyle(active ? StudioPalette.accent : StudioPalette.text)
            .padding(.horizontal, 14).frame(minHeight: 44)
            .background(active ? StudioPalette.tint : StudioPalette.canvas, in: Capsule())
    }
}

struct StudioIconButton: View {
    let icon: String
    let label: String
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            StudioIcon(icon)
                .foregroundStyle(StudioPalette.text)
                .frame(width: 44, height: 44)
                .background(StudioPalette.card, in: Circle())
                .overlay(Circle().stroke(StudioPalette.line, lineWidth: 0.8))
        }
        .accessibilityLabel(label)
    }
}

struct RecordingControl: View {
    let recording: Bool
    let elapsed: Int
    let level: Double
    let action: () -> Void
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @ScaledMetric(relativeTo: .title) private var diameter: CGFloat = 96

    var body: some View {
        VStack(spacing: 10) {
            if recording {
                HStack(spacing: 6) {
                    StudioIcon("wave-circle", size: 16)
                    Text("מקליט").font(.subheadline.weight(.medium))
                }
                .foregroundStyle(Color(red: 1, green: 0.65, blue: 0.73))
                Text(String(format: "%02d:%02d", elapsed / 60, elapsed % 60))
                    .monospacedDigit().font(.system(size: 48, weight: .bold, design: .rounded))
                    .environment(\.layoutDirection, .leftToRight)
            }
            Button(action: action) {
                VStack(spacing: 13) {
                    ZStack {
                        Circle()
                            .fill(LinearGradient(colors: recording
                                ? [.white, StudioPalette.text]
                                : [Color(red: 0.38, green: 0.49, blue: 1), Color(red: 0.09, green: 0.11, blue: 0.78)],
                                startPoint: .topLeading, endPoint: .bottomTrailing))
                            .overlay(Circle().stroke(.white, lineWidth: 2))
                            .shadow(color: Color.indigo.opacity(0.22), radius: 12, y: 8)
                        StudioIcon(recording ? "stop" : "mic-filled", size: 34)
                            .foregroundStyle(recording ? Color(red: 0.85, green: 0.15, blue: 0.29) : .white)
                    }
                    .frame(width: min(136, diameter), height: min(136, diameter))
                    .frame(maxWidth: .infinity)
                    .background {
                        Image(scheme == .dark ? "Listening" : "Speech")
                            .resizable().frame(height: min(146, diameter + 10))
                            .padding(.horizontal, -22)
                            .accessibilityHidden(true)
                    }
                    Text(recording ? "עצירה ותמלול" : "התחלת הקלטה")
                        .font(.headline).foregroundStyle(StudioPalette.text)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            if recording {
                ProgressView(value: level)
                    .tint(StudioPalette.accent)
                    .animation(reduceMotion ? nil : .easeOut(duration: 0.15), value: level)
                    .frame(maxWidth: 200)
                    .accessibilityLabel("עוצמת קול")
            }
        }
    }
}
