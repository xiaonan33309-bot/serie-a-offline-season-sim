import SpriteKit
import UIKit

/// Moments of a match worth more than a line of commentary.
enum PitchCue: Equatable {
    case goal, save, miss, pass, takeOn

    init?(_ event: MatchEvent) {
        switch event.kind {
        case "goal", "ownGoal": self = .goal
        // Only a real chance makes a save or a miss dramatic.
        case "save" where (event.expectedGoals ?? 0) >= (event.shotBody == "head" ? 0.14 : 0.2): self = .save
        // A direct free kick is an event of its own, however long the odds.
        case "save" where event.shotOrigin == "freeKick" && (event.expectedGoals ?? 0) >= 0.03: self = .save
        case "miss" where (event.expectedGoals ?? 0) >= 0.3: self = .miss
        case "pass" where ["through","counterLong","switch","cutback"].contains(event.passType ?? ""): self = .pass
        case "carry" where event.move == "takeOn" && !(event.b ?? "").isEmpty: self = .takeOn
        default: return nil
        }
    }
}

/// Light, rings and sparks drawn over the pitch. Every effect removes itself; nothing here
/// touches the players, the ball or the match.
final class PitchEffects: SKNode {
    private let area: CGSize
    private let boards = SKShapeNode()
    private let light: SKSpriteNode

    init(size: CGSize) {
        area = size
        light = SKSpriteNode(color: .white, size: size)
        super.init()
        zPosition = 20
        light.position = CGPoint(x: size.width/2, y: size.height/2)
        light.alpha = 0
        addChild(light)
        boards.path = CGPath(rect: CGRect(x: 7, y: 7, width: size.width-14, height: size.height-14), transform: nil)
        boards.lineWidth = 7; boards.fillColor = .clear; boards.glowWidth = 5; boards.alpha = 0
        addChild(boards)
    }
    required init?(coder: NSCoder) { nil }

    /// The boards around the pitch glow in the attacking side's colour as the ball nears goal.
    func danger(_ level: CGFloat, color: UIColor) {
        guard boards.action(forKey: "blink") == nil else { return }
        boards.strokeColor = color
        boards.alpha = level*0.75
    }

    func goal(at point: CGPoint, color: UIColor, text: String, calm: Bool) {
        blink(color, times: calm ? 1 : 6)
        flash(.white, strength: calm ? 0.25 : 0.7, times: calm ? 1 : 2)
        for i in 0..<3 { ring(at: point, color: i == 1 ? .white : color, radius: 150, width: 7, delay: Double(i)*0.18) }
        if !calm { sparks(at: point, colors: [color, .white, UIColor(red: 1, green: 0.84, blue: 0.29, alpha: 1)], count: 46, reach: 230) }
        shout(text, color: .white, size: 74, hold: 1.1, calm: calm)
    }
    func save(at point: CGPoint, text: String, calm: Bool) {
        let blue = UIColor(red: 0.45, green: 0.86, blue: 1, alpha: 1)
        flash(blue, strength: calm ? 0.12 : 0.32, times: 1)
        for i in 0..<2 { ring(at: point, color: blue, radius: 85, width: 6, delay: Double(i)*0.14) }
        if !calm { sparks(at: point, colors: [blue, .white], count: 18, reach: 90) }
        shout(text, color: blue, size: 44, hold: 0.8, calm: calm)
    }
    func miss(at point: CGPoint, text: String, calm: Bool) {
        let amber = UIColor(red: 1, green: 0.72, blue: 0.3, alpha: 1)
        flash(amber, strength: calm ? 0.08 : 0.2, times: 1)
        ring(at: point, color: amber, radius: 60, width: 5, delay: 0)
        shout(text, color: amber, size: 40, hold: 0.7, calm: calm)
    }
    /// A ribbon of light along the pass that has just arrived.
    func pass(from start: CGPoint, to end: CGPoint, color: UIColor, calm: Bool) {
        let bend = min(38, hypot(end.x-start.x, end.y-start.y)*0.12)
        let path = CGMutablePath()
        path.move(to: start)
        path.addQuadCurve(to: end, control: CGPoint(x: (start.x+end.x)/2, y: (start.y+end.y)/2+bend))
        for (width, tint, alpha) in [(CGFloat(9), color, CGFloat(0.55)), (3, UIColor.white, 0.95)] {
            let ribbon = SKShapeNode(path: path)
            ribbon.strokeColor = tint; ribbon.lineWidth = width; ribbon.lineCap = .round
            ribbon.glowWidth = calm ? 0 : width*0.6; ribbon.alpha = alpha
            addChild(ribbon)
            ribbon.run(.sequence([.wait(forDuration: 0.15), .fadeOut(withDuration: 0.7), .removeFromParent()]))
        }
        ring(at: end, color: .white, radius: 30, width: 3, delay: 0)
    }
    func takeOn(at point: CGPoint, color: UIColor, calm: Bool) {
        ring(at: point, color: UIColor(red: 1, green: 0.84, blue: 0.29, alpha: 1), radius: 42, width: 5, delay: 0)
        ring(at: point, color: color, radius: 28, width: 4, delay: 0.1)
        if !calm { sparks(at: point, colors: [.white, UIColor(red: 1, green: 0.84, blue: 0.29, alpha: 1)], count: 12, reach: 48) }
    }

    private func flash(_ color: UIColor, strength: CGFloat, times: Int) {
        light.removeAllActions(); light.color = color; light.alpha = 0
        // At most two flashes in a second: safe for photosensitive viewers.
        let one = SKAction.sequence([.fadeAlpha(to: strength, duration: 0.06), .fadeAlpha(to: 0, duration: 0.44)])
        light.run(.repeat(one, count: times))
    }
    private func blink(_ color: UIColor, times: Int) {
        boards.strokeColor = color
        let one = SKAction.sequence([.fadeAlpha(to: 1, duration: 0.2), .fadeAlpha(to: 0.25, duration: 0.3)])
        boards.run(.sequence([.repeat(one, count: times), .fadeOut(withDuration: 0.4)]), withKey: "blink")
    }
    private func ring(at point: CGPoint, color: UIColor, radius: CGFloat, width: CGFloat, delay: TimeInterval) {
        let ring = SKShapeNode(circleOfRadius: radius)
        ring.position = point; ring.strokeColor = color; ring.fillColor = .clear; ring.lineWidth = width
        ring.setScale(0.12); ring.alpha = 0
        addChild(ring)
        let grow = SKAction.scale(to: 1, duration: 0.65); grow.timingMode = .easeOut
        ring.run(.sequence([.wait(forDuration: delay), .fadeAlpha(to: 0.95, duration: 0.03),
                            .group([grow, .fadeOut(withDuration: 0.65)]), .removeFromParent()]))
    }
    private func sparks(at point: CGPoint, colors: [UIColor], count: Int, reach: CGFloat) {
        for i in 0..<count {
            let spark = SKSpriteNode(color: colors[i%colors.count], size: CGSize(width: 7, height: 4))
            let angle = CGFloat.random(in: 0..<(2 * .pi)), far = reach*CGFloat.random(in: 0.35...1)
            spark.position = point; spark.zRotation = angle
            addChild(spark)
            let time = TimeInterval.random(in: 0.6...1.3)
            let fly = SKAction.move(by: CGVector(dx: cos(angle)*far, dy: sin(angle)*far), duration: time)
            fly.timingMode = .easeOut
            spark.run(.sequence([.group([fly, .rotate(byAngle: 7, duration: time), .fadeOut(withDuration: time)]), .removeFromParent()]))
        }
    }
    private func shout(_ text: String, color: UIColor, size: CGFloat, hold: TimeInterval, calm: Bool) {
        childNode(withName: "shout")?.removeFromParent()
        let holder = SKNode(); holder.name = "shout"
        holder.position = CGPoint(x: area.width/2, y: area.height/2)
        for (offset, tint) in [(CGPoint(x: 3, y: -4), UIColor(white: 0, alpha: 0.55)), (.zero, color)] {
            let label = SKLabelNode(fontNamed: "AvenirNext-HeavyItalic")
            label.text = text; label.fontSize = size; label.fontColor = tint; label.position = offset
            label.horizontalAlignmentMode = .center; label.verticalAlignmentMode = .center
            holder.addChild(label)
        }
        // Long words in some languages still fit the pitch.
        let fit = min(1, (area.width-70)/max(1, holder.calculateAccumulatedFrame().width))
        addChild(holder)
        holder.setScale(calm ? fit : fit*1.9); holder.alpha = 0
        let land = SKAction.scale(to: fit, duration: calm ? 0 : 0.22); land.timingMode = .easeIn
        holder.run(.sequence([.group([land, .fadeIn(withDuration: 0.12)]), .wait(forDuration: hold),
                              .fadeOut(withDuration: 0.35), .removeFromParent()]))
    }
}
