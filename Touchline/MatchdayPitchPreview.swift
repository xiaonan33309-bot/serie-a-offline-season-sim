import SwiftUI
import UIKit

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

    static let passDuration: TimeInterval = 2.1
    let slots: [Slot]
    let route: [Int]

    init(shape: String, numbers: [Int?]) {
        let lines = formationLines(shapes.contains(shape) ? shape : "4-3-3")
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

        // Build a passing circuit through occupied slots in the selected formation.
        let occupied = players.filter { $0.number != nil }
        let outfield = occupied.filter { $0.index != 0 }
        var candidates = outfield.count >= 2 ? outfield : occupied
        let targets = [CGPoint(x: 0.32, y: 0.63), CGPoint(x: 0.59, y: 0.35),
                       CGPoint(x: 0.91, y: 0.22), CGPoint(x: 0.86, y: 0.61),
                       CGPoint(x: 0.62, y: 0.78), CGPoint(x: 0.32, y: 0.83)]
        route = targets.compactMap { target in
            func distance(_ slot: Slot) -> CGFloat {
                let dx = slot.position.x - target.x
                let dy = slot.position.y - target.y
                return dx * dx + dy * dy
            }
            guard let index = candidates.indices.min(by: { distance(candidates[$0]) < distance(candidates[$1]) }) else { return nil }
            return candidates.remove(at: index).index
        }
    }

    func frame(in field: CGRect, radius: CGFloat, at time: TimeInterval) -> Frame {
        let base = slots.map {
            CGPoint(x: field.minX + $0.position.x * field.width, y: field.minY + $0.position.y * field.height)
        }
        guard route.count >= 2 else { return Frame(positions: base, pass: nil) }
        let beat = max(0, time) / Self.passDuration
        let leg = Int(floor(beat)) % route.count
        let phase = CGFloat(beat - floor(beat))
        let previous = route[(leg + route.count - 1) % route.count]
        let from = route[leg]
        let to = route[(leg + 1) % route.count]

        // The former receiver still has the ball at the spot where they met the previous pass.
        let release = receivingPoint(for: base[from], facing: base[previous], radius: radius)
        let reception = receivingPoint(for: base[to], facing: base[from], radius: radius)
        var positions = base
        positions[to] = interpolate(base[to], reception, by: progress(phase, from: 0, to: 0.34))
        positions[from] = interpolate(release, base[from], by: progress(phase, from: 0.40, to: 0.87))

        let origin = CGPoint(x: release.x + radius * 0.58, y: release.y + radius * 0.86)
        let destination = CGPoint(x: reception.x + radius * 0.58, y: reception.y + radius * 0.86)
        let ball = interpolate(origin, destination, by: progress(phase, from: 0.30, to: 0.81))
        return Frame(positions: positions, pass: Pass(fromIndex: from, toIndex: to, origin: origin,
                                                      destination: destination, ball: ball))
    }

    private func receivingPoint(for receiver: CGPoint, facing passer: CGPoint, radius: CGFloat) -> CGPoint {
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

struct MatchdayPitchPreview: View {
    @EnvironmentObject private var league: LeagueStore
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
    @State private var appeared = false
    @State private var inViewport = true
    @State private var start = Date()

    let shape: String
    let numbers: [Int?]
    let kit: String

    static func motionEnabled(visible: Bool, phase: ScenePhase, reduceMotion: Bool, voiceOver: Bool) -> Bool {
        visible && phase == .active && !reduceMotion && !voiceOver
    }

    var body: some View {
        let layout = MatchdayPitchLayout(shape: shape, numbers: numbers)
        let active = layout.route.count >= 2 && Self.motionEnabled(visible: appeared && inViewport,
            phase: scenePhase, reduceMotion: reduceMotion, voiceOver: voiceOver)
        let shirt = Color(hex: kit)
        let numberInk = shirt.contrastInkForPitch
        ZStack {
            Canvas { context, size in
                drawTurf(in: context, size: size)
            }
            TimelineView(.animation(minimumInterval: 1.0 / 15, paused: !active)) { tick in
                let time = active ? max(0, tick.date.timeIntervalSince(start)) : MatchdayPitchLayout.passDuration * 0.55
                Canvas { context, size in
                    drawRehearsal(layout, in: context, size: size, time: time, shirt: shirt, numberInk: numberInk)
                }
            }
        }
        .background {
            GeometryReader { proxy in
                let viewport = proxy.bounds(of: .scrollView)
                let intersects = viewport?.intersects(CGRect(origin: .zero, size: proxy.size)) ?? true
                Color.clear.onChange(of: intersects, initial: true) { _, visible in inViewport = visible }
            }
        }
        .onAppear { appeared = true; start = Date() }
        .onDisappear { appeared = false }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(league.tr("阵型演练", "Formation rehearsal", "フォーメーション練習"))
        .accessibilityValue(Text(verbatim: shape + " · " + numbers.compactMap { $0 }.map(String.init).joined(separator: ", ")))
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
                               time: Double, shirt: Color, numberInk: Color) {
        let field = pitch(size)
        guard field.width > 0, field.height > 0 else { return }
        let radius = min(10, field.height * 0.077, field.width * 0.043)
        let frame = layout.frame(in: field, radius: radius, at: time)
        if let pass = frame.pass {
            var lane = Path()
            lane.move(to: pass.origin)
            lane.addLine(to: pass.destination)
            context.stroke(lane, with: .color(Ink.leaf.opacity(0.84)), style: StrokeStyle(lineWidth: 1.25, lineCap: .round, dash: [3, 4]))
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
