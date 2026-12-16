import SwiftUI
import SpriteKit
import UIKit

// Fixed 105×68 m field. Its scene and marker nodes survive SwiftUI clock updates.
final class PitchScene:SKScene{
    private let field=SKNode(), players=SKNode(), ball=SKShapeNode(circleOfRadius:4.7)
    private var markers:[String:SKNode]=[:]
    private struct Shirt:Equatable {let side,number:Int;let keeper:Bool}
    private var shirtByPlayer:[String:Shirt]=[:]
    private var movement:Movement?
    private var stamp=0.0,elapsed=0.0
    private var playbackRate=0.0
    private var kits:[String]=[]
    private var shirtTextures:[String:SKTexture]=[:]
    private var fieldBaked=false
    private var flightStart=CGPoint.zero,flightEnd=CGPoint.zero
    private var playerPaths:[(id:String,node:SKNode,from:CGPoint,dx:CGFloat,dy:CGFloat)]=[]
    /// Share of the current movement already played when its paths were set up.
    private var anchor=0.0
    override init(){super.init(size:CGSize(width:660,height:438));scaleMode = .aspectFit;backgroundColor=UIColor(red:0.09,green:0.29,blue:0.21,alpha:1);addChild(field);addChild(players);ball.zPosition=4;ball.fillColor = .white;ball.strokeColor = .black;ball.lineWidth=1.5;addChild(ball);drawField()}
    required init?(coder:NSCoder){nil}
    override func didMove(to view:SKView){
        guard !fieldBaked,let texture=view.texture(from:field,crop:CGRect(origin:.zero,size:size)) else{return}
        let grass=SKSpriteNode(texture:texture,color:.white,size:size)
        grass.anchorPoint = .zero
        field.removeAllChildren();field.addChild(grass);fieldBaked=true
    }
    private func pt(_ x:Double,_ y:Double)->CGPoint{CGPoint(x:15+x*6,y:15+(68-y)*6)}
    private func drawField(){
        for i in 0..<10{let patch=SKSpriteNode(color:i.isMultiple(of:2) ? UIColor(red:0.12,green:0.37,blue:0.27,alpha:1):UIColor(red:0.14,green:0.40,blue:0.29,alpha:1),size:CGSize(width:63,height:408));patch.anchorPoint = .zero;patch.position=CGPoint(x:CGFloat(15+i*63),y:15);field.addChild(patch)}
        func paint(_ path:UIBezierPath){let node=SKShapeNode(path:path.cgPath);node.strokeColor=UIColor.white.withAlphaComponent(0.67);node.lineWidth=1.6;node.zPosition=1;field.addChild(node)}
        paint(UIBezierPath(rect:CGRect(x:15,y:15,width:630,height:408)))
        let mid=UIBezierPath();mid.move(to:pt(52.5,0));mid.addLine(to:pt(52.5,68));paint(mid)
        paint(UIBezierPath(ovalIn:CGRect(x:330-54.9,y:219-54.9,width:109.8,height:109.8)))
        for side in [0,1]{
            for (depth,width) in [(16.5,40.32),(5.5,18.32),(0.0,7.32)]{
                let x=side==0 ? 15:645-depth*6
                paint(UIBezierPath(rect:CGRect(x:depth==0 && side==0 ? 10:x,y:219-width*3,width:depth==0 ? 5:depth*6,height:width*6)))
            }
            let spot=SKShapeNode(circleOfRadius:2);spot.position=pt(side==0 ? 11:94,34);spot.fillColor = .white;spot.strokeColor = .clear;field.addChild(spot)
        }
    }
    /// Replays know every movement in advance: the scene moves on to the next one the
    /// moment the current one ends instead of waiting for the next clock update.
    private var lookup:((Double)->Movement)?
    /// Where each marker should be by the movement's own path; the drawn marker follows it.
    private var targets:[String:CGPoint]=[:]
    private var shown = -Double.infinity
    private var lastFrame:TimeInterval?
    private var launch:CGPoint?
    /// Each drawn marker's own velocity, in scene points per real second.
    private var velocities:[String:CGVector]=[:]
    func receive(_ game:LiveGame,rate:Double=1,lookup:((Double)->Movement)?=nil){
        self.lookup=lookup
        let now=ProcessInfo.processInfo.systemUptime
        playbackRate=game.phase=="playing" ? rate:0
        // A clock update can land a few milliseconds behind the time already drawn.
        // Holding the drawn time keeps players from stepping back and forth.
        let behind=shown-game.elapsed
        if playbackRate>0,behind>0,behind<1 {elapsed=shown} else {elapsed=game.elapsed}
        stamp=now
        let colors=game.teams.map(\.kit)
        if kits != colors{players.removeAllChildren();markers.removeAll();shirtByPlayer.removeAll();shirtTextures.removeAll();targets.removeAll();velocities.removeAll();kits=colors}
        let ids=Set(game.motion.to.map(\.id))
        for id in Array(markers.keys) where !ids.contains(id){markers.removeValue(forKey:id)?.removeFromParent();shirtByPlayer[id]=nil;targets[id]=nil;velocities[id]=nil}
        for p in game.motion.to {
            let shirt=Shirt(side:p.side,number:p.number,keeper:p.keeper)
            guard shirtByPlayer[p.id] != shirt else{continue}
            markers.removeValue(forKey:p.id)?.removeFromParent();shirtByPlayer[p.id]=shirt
            let code=p.keeper ? (p.side==0 ? "FFC451":"A99CFA"):colors[p.side]
            let value=Int(code,radix:16) ?? 0,r=CGFloat((value>>16)&255)/255,g=CGFloat((value>>8)&255)/255,b=CGFloat(value&255)/255
            let key="\(p.side)-\(code)"
            let size=CGSize(width:30,height:30)
            let texture:SKTexture
            if let cached=shirtTextures[key]{texture=cached}
            else{
                let image=UIGraphicsImageRenderer(size:size).image{ _ in
                    let circle=UIBezierPath(ovalIn:CGRect(x:1,y:1,width:28,height:28))
                    UIColor(red:r,green:g,blue:b,alpha:1).setFill();circle.fill()
                    (p.side==0 ? UIColor.white:UIColor(white:0.12,alpha:1)).setStroke()
                    circle.lineWidth=2;circle.stroke()
                }
                texture=SKTexture(image:image);shirtTextures[key]=texture
            }
            let holder=SKSpriteNode(texture:texture,color:.white,size:size)
            let label=SKLabelNode(fontNamed:"AvenirNext-Heavy");label.fontSize=17;label.text=String(p.number);label.fontColor=(r*0.299+g*0.587+b*0.114)>0.59 ? .black:.white
            label.horizontalAlignmentMode = .center;label.verticalAlignmentMode = .center;holder.addChild(label);players.addChild(holder);markers[p.id]=holder
        }
        var m=game.motion
        // A replay update that still names the movement before the one already drawn
        // (it was read a moment earlier) leaves the current one in place.
        if lookup != nil,playbackRate>0,let current=movement,m.begin<current.begin,elapsed>=current.begin {m=current}
        // Clock updates within one movement keep its paths: only a new movement (or a
        // changed set of markers) sets them up again.
        let fresh=movement?.begin != m.begin || movement?.end != m.end || playerPaths.count != min(m.from.count,m.to.count)
            || zip(playerPaths,m.to).contains{path,b in markers[b.id] !== path.node}
        if fresh {start(m,at:elapsed)}
        render(at:elapsed,step:0)
    }
    private func start(_ m:Movement,at now:Double){
        movement=m
        let duration=max(0.01,m.end-m.begin)
        // Each marker continues from where its path had reached, so an update that arrives
        // late or early never makes it jump; it covers the rest of the movement.
        anchor=max(0,min(0.95,(now-m.begin)/duration))
        playerPaths=zip(m.from,m.to).compactMap{a,b in
            guard let node=markers[b.id] else{return nil}
            let source=pt(a.x,a.y),to=pt(b.x,b.y)
            let from=targets[b.id] ?? CGPoint(x:source.x+(to.x-source.x)*anchor,y:source.y+(to.y-source.y)*anchor)
            return (b.id,node,from,to.x-from.x,to.y-from.y)
        }
        func marker(_ id:String?,at second:Double)->CGPoint? {
            guard let id,let node=markers[id],let path=playerPaths.first(where:{$0.node===node}) else{return nil}
            let u=CGFloat(local(second/duration))
            return CGPoint(x:path.from.x+path.dx*u,y:path.from.y+path.dy*u)
        }
        flightStart=marker(m.sourceID,at:m.delay) ?? pt(m.ballFrom.x,m.ballFrom.y)
        flightEnd=marker(m.receiverID,at:m.delay+m.travel) ?? pt(m.ballTo.x,m.ballTo.y)
        launch=nil
    }
    /// Progress through the part of the movement still to be drawn.
    private func local(_ progress:Double)->Double {
        max(0,min(1,(progress-anchor)/max(0.05,1-anchor)))
    }
    override func update(_ currentTime:TimeInterval){
        let step=lastFrame.map{max(0,min(0.1,currentTime-$0))} ?? 0
        lastFrame=currentTime
        guard playbackRate>0 else{return}
        let now=elapsed+max(0,ProcessInfo.processInfo.systemUptime-stamp)*playbackRate
        if let lookup,let m=movement,now>=m.end {
            let next=lookup(now)
            if next.begin>m.begin {start(next,at:now)}
        }
        render(at:now,step:step)
    }
    private func render(at now:Double,step:TimeInterval){
        guard let m=movement else{return}
        shown=now
        // Each movement runs at constant speed toward its end point. Every few seconds a
        // new movement turns players onto a new line. The drawn marker chases its path
        // point like a body with momentum (a critically damped spring, as games use for
        // character motion): it speeds up, slows down and runs a curve into each turn,
        // with no step in speed or direction. Paused or still pitches show the exact
        // positions.
        let t=CGFloat(local((now-m.begin)/max(0.01,m.end-m.begin)))
        let smooth=CGFloat(0.22/max(1,playbackRate).squareRoot())
        let omega=2/smooth,x=omega*CGFloat(step)
        let decay=1/(1+x+0.48*x*x+0.235*x*x*x)
        for path in playerPaths {
            let target=CGPoint(x:path.from.x+path.dx*t,y:path.from.y+path.dy*t)
            targets[path.id]=target
            let drawn=path.node.position
            // Kick-offs and substitutions place players afresh: no glide across the pitch.
            if playbackRate==0 || drawn == .zero || hypot(target.x-drawn.x,target.y-drawn.y)>90 {
                path.node.position=target;velocities[path.id]=CGVector.zero;continue
            }
            let v=velocities[path.id] ?? .zero
            let cx=drawn.x-target.x,cy=drawn.y-target.y
            let tx=(v.dx+omega*cx)*CGFloat(step),ty=(v.dy+omega*cy)*CGFloat(step)
            velocities[path.id]=CGVector(dx:(v.dx-omega*tx)*decay,dy:(v.dy-omega*ty)*decay)
            path.node.position=CGPoint(x:target.x+(cx+tx)*decay,y:target.y+(cy+ty)*decay)
        }
        let raw=max(0,min(1,(now-m.begin-m.delay)/max(0.1,m.travel)))
        if raw==0,let source=m.sourceID,let node=markers[source] {ball.position=node.position;return}
        if raw==1,let receiver=m.receiverID,let node=markers[receiver] {ball.position=node.position;return}
        // The ball leaves the passer's drawn marker and lands on the receiver's, so it
        // never jumps at either end of a pass.
        if launch==nil {launch=m.sourceID.flatMap{markers[$0]?.position} ?? flightStart}
        let from=launch ?? flightStart,to=m.receiverID.flatMap{markers[$0]?.position} ?? flightEnd
        ball.position=CGPoint(x:from.x+(to.x-from.x)*raw,y:from.y+(to.y-from.y)*raw)
    }
}
@MainActor private final class PitchOwner:ObservableObject{let scene=PitchScene()}
struct PitchView:View{
    let game:LiveGame
    var rate:Double=1
    /// Every movement of a recorded match, by second, when the whole track is known.
    var lookup:((Double)->Movement)?=nil
    @EnvironmentObject var league:LeagueStore
    @StateObject private var renderer=PitchOwner()
    var body:some View{
        // Players only move while the match is playing; at half-time and full time
        // the pitch is still, so it redraws a few times a second instead of 60.
        SpriteView(scene:renderer.scene,preferredFramesPerSecond:rate==0 || game.phase != "playing" ? 5:60)
            .aspectRatio(660/438.0,contentMode:.fit).clipShape(RoundedRectangle(cornerRadius:12))
            .onAppear{renderer.scene.receive(game,rate:rate,lookup:lookup)}
            .onChange(of:game.elapsed){_,_ in renderer.scene.receive(game,rate:rate,lookup:lookup)}
            .onChange(of:rate){_,_ in renderer.scene.receive(game,rate:rate,lookup:lookup)}
            .accessibilityLabel(Text(league.tr("比赛球场","Match pitch","試合ピッチ")))
            .accessibilityValue(Text("\(game.teams[0].club) \(game.score[0]), \(game.teams[1].club) \(game.score[1])"))
    }
}
