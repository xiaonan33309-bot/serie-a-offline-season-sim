import SwiftUI
import UIKit

enum MatchdayRehearsalPattern: String, CaseIterable {
    case wideTriangle = "4-3-3", wideService = "4-4-2", centralPair = "3-5-2"
    case doublePivot = "4-2-3-1", switchFlanks = "3-4-3", wingBackOverlap = "5-3-2"

    // Indices follow the lineup editor, from the goalkeeper through each formation line.
    var slotOrder: [Int] {
        switch self {
        case .wideTriangle: return [4, 6, 10, 7, 9, 3]
        case .wideService: return [1, 5, 9, 10, 7, 3]
        case .centralPair: return [2, 6, 5, 9, 10, 7, 3]
        case .doublePivot: return [2, 5, 6, 8, 10, 9, 4]
        case .switchFlanks: return [1, 4, 5, 10, 7, 6, 2]
        case .wingBackOverlap: return [4, 8, 5, 10, 9, 7, 3]
        }
    }

    func title(in language: Language) -> String {
        switch self {
        case .wideTriangle: return language.text("边路三角", "Wide triangle", "サイドの三角形")
        case .wideService: return language.text("边路找双锋", "Wide to front two", "サイドから2トップへ")
        case .centralPair: return language.text("中路找双锋", "Central link-up", "中央から2トップへ")
        case .doublePivot: return language.text("双后腰串联", "Double-pivot build-up", "ダブルボランチ")
        case .switchFlanks: return language.text("转移弱侧", "Switch of play", "サイドチェンジ")
        case .wingBackOverlap: return language.text("翼卫前插", "Wing-back overlap", "WBの攻め上がり")
        }
    }
}

struct MatchdayPitchLayout {
    struct Slot {
        let index: Int
        let number: Int?
        let position: CGPoint
    }

    struct Pass {
        let fromIndex, toIndex: Int
        let origin, destination, ball: CGPoint
    }

    struct Frame {
        let positions: [CGPoint]
        let pass: Pass?
    }

    enum Moment: Equatable { case support, passing, received }

    struct Step {
        let previous, fromIndex, toIndex: Int
        let fraction: CGFloat
        var moment: Moment {
            if fraction < MatchdayPitchLayout.releaseFraction { return .support }
            if fraction < MatchdayPitchLayout.arrivalFraction { return .passing }
            return .received
        }
    }

    static let passDuration: TimeInterval = 4
    static let releaseFraction: CGFloat = 0.30
    static let arrivalFraction: CGFloat = 0.81
    let pattern: MatchdayRehearsalPattern
    let slots: [Slot]
    let route: [Int]

    init(shape: String, numbers: [Int?]) {
        pattern = MatchdayRehearsalPattern(rawValue: shape) ?? .wideTriangle
        // Players stand in the chosen formation; one without its own drill borrows the 4-3-3 one.
        let own = formationLines(shape)
        let lines = own.last?.upperBound == 11 && own.count >= 3 ? own : formationLines(pattern.rawValue)
        var players: [Slot] = []
        for (line, indices) in lines.enumerated() {
            for (row, index) in indices.enumerated() {
                let x = 0.08 + 0.84 * CGFloat(line) / CGFloat(lines.count - 1)
                let y = CGFloat(row + 1) / CGFloat(indices.count + 1)
                players.append(Slot(index: index, number: numbers.indices.contains(index) ? numbers[index] : nil,
                                    position: CGPoint(x: x, y: y)))
            }
        }
        slots = players

        route = pattern.slotOrder.filter { players[$0].number != nil }
    }

    func step(at time: TimeInterval) -> Step? {
        guard route.count >= 2 else { return nil }
        let beat = max(0, time) / Self.passDuration
        let leg = Int(floor(beat)) % route.count
        return Step(previous: route[(leg + route.count - 1) % route.count], fromIndex: route[leg],
                    toIndex: route[(leg + 1) % route.count], fraction: CGFloat(beat - floor(beat)))
    }

    func frame(in field: CGRect, radius: CGFloat, at time: TimeInterval) -> Frame {
        frame(in: field, radius: radius, step: step(at: time))
    }

    func frame(in field: CGRect, radius: CGFloat, step: Step?) -> Frame {
        let base = slots.map {
            CGPoint(x: field.minX + $0.position.x * field.width, y: field.minY + $0.position.y * field.height)
        }
        guard let step else { return Frame(positions: base, pass: nil) }
        let phase = step.fraction, previous = step.previous, from = step.fromIndex, to = step.toIndex

        // The former receiver still has the ball at the spot where they met the previous pass.
        let release = receivingPoint(for: from, facing: previous, base: base, radius: radius)
        let reception = receivingPoint(for: to, facing: from, base: base, radius: radius)
        var positions = base
        positions[to] = interpolate(base[to], reception, by: progress(phase, from: 0, to: 0.34))
        positions[from] = interpolate(release, base[from], by: progress(phase, from: 0.40, to: 0.87))

        let origin = CGPoint(x: release.x + radius * 0.58, y: release.y + radius * 0.86)
        let destination = CGPoint(x: reception.x + radius * 0.58, y: reception.y + radius * 0.86)
        let ball = interpolate(origin, destination, by: progress(phase, from: Self.releaseFraction, to: Self.arrivalFraction))
        return Frame(positions: positions, pass: Pass(fromIndex: from, toIndex: to, origin: origin,
                                                      destination: destination, ball: ball))
    }

    private func receivingPoint(for slot: Int, facing source: Int, base: [CGPoint], radius: CGFloat) -> CGPoint {
        let receiver = base[slot], passer = base[source]
        if pattern == .wingBackOverlap, slot == 5 {
            // The wing-back runs upfield outside the right midfielder before the return pass.
            return CGPoint(x: receiver.x + radius * 1.9, y: receiver.y + radius * 0.32)
        }
        let dx = passer.x - receiver.x
        let dy = passer.y - receiver.y
        let separation = hypot(dx, dy)
        guard separation > 0 else { return receiver }
        let stride = min(radius * 1.15, separation * 0.24) / separation
        return CGPoint(x: receiver.x + dx * stride, y: receiver.y + dy * stride)
    }

    private func progress(_ phase: CGFloat, from start: CGFloat, to end: CGFloat) -> CGFloat {
        let t = min(1, max(0, (phase - start) / (end - start)))
        return t * t * (3 - 2 * t)
    }

    private func interpolate(_ start: CGPoint, _ end: CGPoint, by t: CGFloat) -> CGPoint {
        CGPoint(x: start.x + (end.x - start.x) * t, y: start.y + (end.y - start.y) * t)
    }
}

struct MatchdayRehearsalStage: View {
    @EnvironmentObject private var league: LeagueStore
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
    @Environment(\.dynamicTypeSize) private var typeSize
    @ScaledMetric(relativeTo: .caption) private var legendWidth: CGFloat = 117
    @State private var appeared = false
    @State private var inViewport = true
    @State private var start = Date()

    let shape: String
    let numbers: [Int?]
    let names: [String?]
    let kit: String
    let editable: Bool

    init(shape: String, numbers: [Int?], names: [String?], kit: String, editable: Bool) {
        self.shape = shape
        self.numbers = numbers
        self.names = names
        self.kit = kit
        self.editable = editable
    }

    var body: some View {
        let layout = MatchdayPitchLayout(shape: shape, numbers: numbers)
        let active = layout.route.count >= 2 && MatchdayPitchPreview.motionEnabled(visible: appeared && inViewport,
            phase: scenePhase, reduceMotion: reduceMotion, voiceOver: voiceOver)
        let shirt = Color(hex: kit)
        let numberInk = shirt.contrastInkForPitch
        let language = league.language.resolved
        let title = language.text("赛前演练", "Pre-match drill", "試合前の練習")
        let drill = shape.isEmpty ? "" : layout.pattern.title(in: language)
        let edit = editable ? language.text("调整首发", "Edit XI", "先発を変更") : nil
        let support = language.text("接应", "Showing for ball", "パスを呼ぶ")
        let passTo = language.text("传给", "Pass to", "パス先")
        let received = language.text("接球", "Receiving", "トラップ")
        let identities = numbers.enumerated().map { index, number -> String in
            guard let number else { return "" }
            let name = names.indices.contains(index) ? names[index] : nil
            return ["#\(number)", name].compactMap { $0 }.joined(separator: " ")
        }
        let stacked = typeSize >= .xxLarge
        let arrangement = stacked ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6)) :
                                    AnyLayout(HStackLayout(alignment: .center, spacing: 8))
        return TimelineView(.animation(minimumInterval: 1.0 / 15, paused: !active)) { tick in
            let time = active ? max(0, tick.date.timeIntervalSince(start)) : MatchdayPitchLayout.passDuration * 0.55
            let step = layout.step(at: time)
            let caption = step.map { step -> RehearsalCaption in
                let actor = step.moment == .passing ? step.fromIndex : step.toIndex
                let action: String
                switch step.moment {
                case .support: action = support
                case .passing: action = passTo + (numbers[step.toIndex].map { " #\($0)" } ?? "")
                case .received: action = received
                }
                return RehearsalCaption(action: action, player: identities[actor])
            }
            arrangement {
                RehearsalLegend(title: title, drill: drill, shape: shape, edit: edit, caption: caption,
                                animate: active, largeText: typeSize.isAccessibilitySize)
                    .equatable()
                    .frame(width: stacked ? nil : legendWidth, alignment: .leading)
                    .frame(maxWidth: stacked ? .infinity : nil, alignment: .leading)
                MatchdayPitchPreview(layout: layout, step: step, shirt: shirt, numberInk: numberInk)
                    .frame(maxWidth: .infinity).frame(height: stacked ? 140 : 121)
                    .clipShape(RoundedRectangle(cornerRadius: 7))
                    .accessibilityHidden(true)
            }
        }
        .padding(.vertical, 8).padding(.horizontal, 12)
        .contentShape(Rectangle())
        .background {
            GeometryReader { proxy in
                let viewport = proxy.bounds(of: .scrollView)
                let intersects = viewport?.intersects(CGRect(origin: .zero, size: proxy.size)) ?? true
                Color.clear.onChange(of: intersects, initial: true) { _, visible in inViewport = visible }
            }
        }
        .onAppear { appeared = true; start = Date() }
        .onDisappear { appeared = false }
        .accessibilityElement(children: .combine)
        .accessibilityValue(Text(verbatim: numbers.compactMap { $0 }.map(String.init).joined(separator: ", ")))
    }
}

private struct RehearsalCaption: Equatable {
    let action: String
    let player: String
}

private struct RehearsalLegend: View, Equatable {
    let title, drill, shape: String
    let edit: String?
    let caption: RehearsalCaption?
    let animate, largeText: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(verbatim: title).font(.caption2.weight(.semibold)).foregroundStyle(.white.opacity(0.76))
            Text(verbatim: drill).font(.subheadline.bold()).foregroundStyle(.white)
            HStack(spacing: 4) {
                Text(verbatim: shape).font(.caption.weight(.bold).monospacedDigit()).foregroundStyle(.white.opacity(0.88))
                if let edit {
                    Text(verbatim: edit).font(.caption2.weight(.semibold)).foregroundStyle(Ink.leaf)
                    Image(systemName: "chevron.forward").font(.caption2.bold()).foregroundStyle(Ink.leaf).accessibilityHidden(true)
                }
            }
            if let caption {
                VStack(alignment: .leading, spacing: 1) {
                    Text(verbatim: caption.action).font(.caption2.weight(.semibold)).foregroundStyle(Ink.leaf)
                    Text(verbatim: caption.player).font(.caption.weight(.semibold)).foregroundStyle(.white)
                        .lineLimit(largeText ? nil : 2)
                }
                .padding(.top, 5)
                .contentTransition(.opacity)
                .animation(animate ? .easeInOut(duration: 0.16) : nil, value: caption)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
    }
}

struct MatchdayPitchPreview: View {
    let layout: MatchdayPitchLayout
    let step: MatchdayPitchLayout.Step?
    let shirt, numberInk: Color

    static func motionEnabled(visible: Bool, phase: ScenePhase, reduceMotion: Bool, voiceOver: Bool) -> Bool {
        visible && phase == .active && !reduceMotion && !voiceOver
    }

    var body: some View {
        Canvas { context, size in
            drawTurf(in: context, size: size)
            drawRehearsal(layout, in: context, size: size, step: step, shirt: shirt, numberInk: numberInk)
        }
    }

    private func pitch(_ size: CGSize) -> CGRect {
        CGRect(origin: .zero, size: size).insetBy(dx: min(9, size.width / 28), dy: min(7, size.height / 18))
    }

    private func drawTurf(in context: GraphicsContext, size: CGSize) {
        let bounds = CGRect(origin: .zero, size: size)
        context.fill(Path(bounds), with: .linearGradient(Gradient(colors: [Color(hex: "21594A"), Color(hex: "123E33")]),
                                                          startPoint: .zero, endPoint: CGPoint(x: size.width, y: size.height)))
        let field = pitch(size)
        guard field.width > 0, field.height > 0 else { return }
        let strip = field.width / 8
        for index in stride(from: 0, to: 8, by: 2) {
            let grass = CGRect(x: field.minX + CGFloat(index) * strip, y: field.minY, width: strip, height: field.height)
            context.fill(Path(grass), with: .color(.white.opacity(0.035)))
        }
        var lines = Path(field)
        lines.move(to: CGPoint(x: field.midX, y: field.minY))
        lines.addLine(to: CGPoint(x: field.midX, y: field.maxY))
        let circle = field.height * 0.25
        lines.addEllipse(in: CGRect(x: field.midX - circle / 2, y: field.midY - circle / 2, width: circle, height: circle))
        for left in [true, false] {
            let goalWidth = field.width * 0.14
            let goalDepth = field.height * 0.57
            lines.addRect(CGRect(x: left ? field.minX : field.maxX - goalWidth, y: field.midY - goalDepth / 2,
                                 width: goalWidth, height: goalDepth))
            let sixYards = field.width * 0.047
            lines.addRect(CGRect(x: left ? field.minX : field.maxX - sixYards, y: field.midY - goalDepth / 4,
                                 width: sixYards, height: goalDepth / 2))
        }
        context.stroke(lines, with: .color(.white.opacity(0.34)), lineWidth: 0.75)
    }

    private func drawRehearsal(_ layout: MatchdayPitchLayout, in context: GraphicsContext, size: CGSize,
                               step: MatchdayPitchLayout.Step?, shirt: Color, numberInk: Color) {
        let field = pitch(size)
        guard field.width > 0, field.height > 0 else { return }
        let radius = min(10, field.height * 0.077, field.width * 0.043)
        let frame = layout.frame(in: field, radius: radius, step: step)
        if let pass = frame.pass, let step {
            drawPass(pass, step: step, frame: frame, radius: radius, in: context)
        }
        for slot in layout.slots {
            let point = frame.positions[slot.index]
            let circle = Path(ellipseIn: CGRect(x: point.x - radius, y: point.y - radius, width: radius * 2, height: radius * 2))
            guard let number = slot.number else {
                context.stroke(circle, with: .color(.white.opacity(0.45)), style: StrokeStyle(lineWidth: 0.9, dash: [2, 2]))
                continue
            }
            context.fill(circle, with: .color(slot.index == 0 ? Color(hex: "F6D27D") : shirt))
            context.stroke(circle, with: .color(.white.opacity(0.9)), lineWidth: 1.25)
            let label = Text(verbatim: String(number)).font(.system(size: radius * 1.16, weight: .heavy, design: .rounded)).foregroundColor(slot.index == 0 ? .black : numberInk)
            context.draw(label, at: point)
        }
        if let ball = frame.pass?.ball {
            let r = max(2.2, radius * 0.42)
            let dot = Path(ellipseIn: CGRect(x: ball.x - r, y: ball.y - r, width: 2 * r, height: 2 * r))
            context.fill(dot, with: .color(.white))
            context.stroke(dot, with: .color(.black.opacity(0.7)), lineWidth: 1)
        }
    }

    private func drawPass(_ pass: MatchdayPitchLayout.Pass, step: MatchdayPitchLayout.Step,
                          frame: MatchdayPitchLayout.Frame, radius: CGFloat, in context: GraphicsContext) {
        let dx = pass.destination.x - pass.origin.x, dy = pass.destination.y - pass.origin.y
        let length = hypot(dx, dy)
        guard length > 0 else { return }
        let ux = dx / length, uy = dy / length
        var lane = Path()
        lane.move(to: pass.origin)
        lane.addLine(to: pass.destination)
        context.stroke(lane, with: .color(Ink.leaf.opacity(0.55)),
                       style: StrokeStyle(lineWidth: 1.15, lineCap: .round, dash: [2.5, 3.5]))
        let arrow = CGPoint(x: pass.origin.x + dx * 0.68, y: pass.origin.y + dy * 0.68)
        let arrowSize = min(4, radius * 0.6)
        var head = Path()
        head.move(to: CGPoint(x: arrow.x - (ux + uy * 0.65) * arrowSize, y: arrow.y - (uy - ux * 0.65) * arrowSize))
        head.addLine(to: arrow)
        head.addLine(to: CGPoint(x: arrow.x - (ux - uy * 0.65) * arrowSize, y: arrow.y - (uy + ux * 0.65) * arrowSize))
        context.stroke(head, with: .color(Ink.leaf.opacity(0.9)), style: StrokeStyle(lineWidth: 1.35, lineCap: .round, lineJoin: .round))

        func ring(at slot: Int, extra: CGFloat) -> Path {
            let center = frame.positions[slot]
            let r = radius + extra
            return Path(ellipseIn: CGRect(x: center.x - r, y: center.y - r, width: 2 * r, height: 2 * r))
        }
        if step.moment != .received {
            context.stroke(ring(at: pass.toIndex, extra: 2.7), with: .color(Ink.leaf.opacity(0.84)),
                           style: StrokeStyle(lineWidth: 1.25, lineCap: .round, dash: [2, 3]))
        }
        switch step.moment {
        case .support:
            context.stroke(ring(at: pass.fromIndex, extra: 2), with: .color(Ink.leaf.opacity(0.94)), lineWidth: 1.7)
        case .passing:
            let travelled = hypot(pass.ball.x - pass.origin.x, pass.ball.y - pass.origin.y)
            let tail = min(travelled, radius * 2.4)
            let end = CGPoint(x: pass.ball.x - ux * tail, y: pass.ball.y - uy * tail)
            var trail = Path()
            trail.move(to: end)
            trail.addLine(to: pass.ball)
            if tail > 0.01 {
                context.stroke(trail, with: .linearGradient(Gradient(colors: [Ink.leaf.opacity(0.1), Ink.leaf]),
                    startPoint: end, endPoint: pass.ball), style: StrokeStyle(lineWidth: 2.25, lineCap: .round))
            }
        case .received:
            context.stroke(ring(at: pass.toIndex, extra: 2), with: .color(Ink.leaf.opacity(0.94)), lineWidth: 1.7)
            let progress = (step.fraction - MatchdayPitchLayout.arrivalFraction) / (1 - MatchdayPitchLayout.arrivalFraction)
            context.stroke(ring(at: pass.toIndex, extra: 2 + progress * radius * 0.85),
                           with: .color(Ink.leaf.opacity(Double(1 - progress) * 0.62)), lineWidth: 1.35)
        }
    }
}

private extension Color {
    var contrastInkForPitch: Color {
        var red: CGFloat = 0, green: CGFloat = 0, blue: CGFloat = 0, alpha: CGFloat = 0
        guard UIColor(self).getRed(&red, green: &green, blue: &blue, alpha: &alpha) else { return .white }
        func linear(_ channel: CGFloat) -> CGFloat {
            channel <= 0.04045 ? channel / 12.92 : pow((channel + 0.055) / 1.055, 2.4)
        }
        let lightness = 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue)
        return lightness > 0.179 ? .black : .white
    }
}
