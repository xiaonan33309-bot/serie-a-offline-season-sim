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
    /// One marker's run through the rest of a movement: a curve that leaves in the
    /// direction the player was already running and reaches the movement's end point.
    private struct Run {
        let id:String,node:SKNode,start,end:CGPoint,leave,arrive:CGVector
        /// Share of the remaining movement the run takes; a receiver arrives with the ball.
        let share:CGFloat
        /// Match seconds the curve covers.
        let span:Double
        /// Position and velocity (scene points per match second) at local progress u.
        func at(_ u:CGFloat)->(CGPoint,CGVector) {
            let s=min(1,max(0,u/share))
            if s>=1 {return (end,share<1 ? .zero:CGVector(dx:arrive.dx/CGFloat(span),dy:arrive.dy/CGFloat(span)))}
            let s2=s*s,s3=s2*s
            let a=2*s3-3*s2+1,b=s3-2*s2+s,c = -2*s3+3*s2,d=s3-s2
            let da=6*s2-6*s,db=3*s2-4*s+1,dc = -6*s2+6*s,dd=3*s2-2*s
            let point=CGPoint(x:a*start.x+b*leave.dx+c*end.x+d*arrive.dx,y:a*start.y+b*leave.dy+c*end.y+d*arrive.dy)
            let k=1/CGFloat(span)
            return (point,CGVector(dx:(da*start.x+db*leave.dx+dc*end.x+dd*arrive.dx)*k,dy:(da*start.y+db*leave.dy+dc*end.y+dd*arrive.dy)*k))
        }
    }
    private var playerPaths:[Run]=[]
    private let shadow=SKShapeNode(ellipseOf:CGSize(width:10,height:6))
    private var ghosts:[SKShapeNode]=[]
    private var trail:[CGPoint]=[]
    /// Share of the current movement already played when its paths were set up.
    private var anchor=0.0
    override init(){super.init(size:CGSize(width:660,height:438));scaleMode = .aspectFit;backgroundColor=UIColor(red:0.09,green:0.29,blue:0.21,alpha:1);addChild(field);addChild(players);ball.zPosition=4;ball.fillColor = .white;ball.strokeColor = .black;ball.lineWidth=1.5;addChild(ball);drawField();dressBall()}
    private func dressBall(){
        shadow.fillColor=UIColor(white:0,alpha:0.35);shadow.strokeColor = .clear;shadow.zPosition=3;addChild(shadow)
        // A short fading trail behind fast balls (shots, long passes).
        ghosts=(0..<3).map{i in
            let ghost=SKShapeNode(circleOfRadius:4.2-CGFloat(i)*0.8);ghost.fillColor=UIColor(white:1,alpha:0.32-CGFloat(i)*0.09);ghost.strokeColor = .clear;ghost.zPosition=3.5;ghost.isHidden=true;addChild(ghost);return ghost
        }
    }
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
            label.horizontalAlignmentMode = .center;label.verticalAlignmentMode = .center;holder.addChild(label)
            // A small arrow on the rim shows which way the player is running.
            let arrow=UIBezierPath();arrow.move(to:CGPoint(x:-3,y:-4.5));arrow.addLine(to:CGPoint(x:4,y:0));arrow.addLine(to:CGPoint(x:-3,y:4.5));arrow.close()
            let facing=SKShapeNode(path:arrow.cgPath);facing.name="facing";facing.fillColor = .white;facing.strokeColor=UIColor(white:0,alpha:0.5);facing.lineWidth=0.8;facing.isHidden=true;holder.addChild(facing)
            players.addChild(holder);markers[p.id]=holder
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
        // How fast each player was running when the new movement takes over.
        var running:[String:CGVector]=[:]
        if let old=movement {
            let u=CGFloat(local((now-old.begin)/max(0.01,old.end-old.begin)))
            for run in playerPaths {running[run.id]=run.at(u).1}
        }
        movement=m
        let duration=max(0.01,m.end-m.begin)
        // Each marker continues from where its path had reached, so an update that arrives
        // late or early never makes it jump; it covers the rest of the movement.
        anchor=max(0,min(0.95,(now-m.begin)/duration))
        let remaining=duration*max(0.05,1-anchor)
        let catchAt=((m.delay+m.travel)/duration-anchor)/max(0.05,1-anchor)
        playerPaths=zip(m.from,m.to).compactMap{a,b in
            guard let node=markers[b.id] else{return nil}
            let source=pt(a.x,a.y),to=pt(b.x,b.y)
            let from=targets[b.id] ?? CGPoint(x:source.x+(to.x-source.x)*anchor,y:source.y+(to.y-source.y)*anchor)
            // The receiver times the run to meet the ball and slows to take it;
            // everyone else keeps running through the end point into the next movement.
            let receives=b.id==m.receiverID && catchAt<1
            // Not everyone runs for the whole movement: some reach their place early and
            // stand, so the players do not all start and stop together.
            let settles=!receives && b.id != m.sourceID ? settle(b.id,m.begin):nil
            let rest=settles.map{max($0,min(1,hypot(to.x-from.x,to.y-from.y)/CGFloat(36*remaining)))} ?? 1
            let share=receives ? CGFloat(max(0.2,catchAt)):rest
            let span=remaining*Double(share)
            let chord=CGVector(dx:to.x-from.x,dy:to.y-from.y),length=hypot(chord.dx,chord.dy)
            var leave=running[b.id].map{CGVector(dx:$0.dx*CGFloat(span),dy:$0.dy*CGFloat(span))} ?? chord
            // A short run cannot carry a long sprint into it: cap the start speed so the
            // curve never loops past its end point.
            let cap=1.5*length+6,size=hypot(leave.dx,leave.dy)
            if size>cap {leave=CGVector(dx:leave.dx*cap/size,dy:leave.dy*cap/size)}
            let arrive=receives ? CGVector(dx:chord.dx*0.3,dy:chord.dy*0.3):share<1 ? .zero:chord
            return Run(id:b.id,node:node,start:from,end:to,leave:leave,arrive:arrive,share:share,span:max(0.01,span))
        }
        func marker(_ id:String?,at second:Double)->CGPoint? {
            guard let id,let run=playerPaths.first(where:{$0.id==id}) else{return nil}
            return run.at(CGFloat(local(second/duration))).0
        }
        flightStart=marker(m.sourceID,at:m.delay) ?? pt(m.ballFrom.x,m.ballFrom.y)
        flightEnd=marker(m.receiverID,at:m.delay+m.travel) ?? pt(m.ballTo.x,m.ballTo.y)
        launch=nil
    }
    /// The share of a movement after which this player stands still, for about half of the
    /// runs; nil when he keeps running into the next movement. Fixed per player and movement.
    private func settle(_ id:String,_ begin:Double)->CGFloat? {
        var hash=UInt64(max(0,begin)) &* 0x9E3779B97F4A7C15 &+ 0xCBF29CE484222325
        for byte in id.utf8 {hash=(hash ^ UInt64(byte)) &* 0x100000001B3}
        hash ^= hash>>32
        let value=CGFloat(hash%1000)/1000
        return value<0.5 ? 0.5+value*0.8:nil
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
        // Each run is a curve that starts in the direction the player was already going.
        // The drawn marker then chases its run point like a body with momentum (a
        // critically damped spring, as games use for character motion): it speeds up,
        // slows down and rounds off whatever corner is left, with no step in speed or
        // direction. Paused or still pitches show the exact positions.
        let u=CGFloat(local((now-m.begin)/max(0.01,m.end-m.begin)))
        let smooth=CGFloat(0.15/max(1,playbackRate).squareRoot())
        let omega=2/smooth,x=omega*CGFloat(step)
        let decay=1/(1+x+0.48*x*x+0.235*x*x*x)
        for run in playerPaths {
            let target=run.at(u).0
            targets[run.id]=target
            let drawn=run.node.position
            // Kick-offs and substitutions place players afresh: no glide across the pitch.
            if playbackRate==0 || drawn == .zero || hypot(target.x-drawn.x,target.y-drawn.y)>90 {
                run.node.position=target;velocities[run.id]=CGVector.zero;continue
            }
            let v=velocities[run.id] ?? .zero
            let cx=drawn.x-target.x,cy=drawn.y-target.y
            let tx=(v.dx+omega*cx)*CGFloat(step),ty=(v.dy+omega*cy)*CGFloat(step)
            let next=CGVector(dx:(v.dx-omega*tx)*decay,dy:(v.dy-omega*ty)*decay)
            velocities[run.id]=next
            run.node.position=CGPoint(x:target.x+(cx+tx)*decay,y:target.y+(cy+ty)*decay)
            // Running faster than about 1 m/s shows the arrow; standing players hide it.
            if let facing=run.node.childNode(withName:"facing"),step>0 {
                let pace=hypot(next.dx,next.dy)/CGFloat(playbackRate)
                facing.isHidden=pace<6
                if pace>=6 {let angle=atan2(next.dy,next.dx);facing.zRotation=angle;facing.position=CGPoint(x:cos(angle)*17,y:sin(angle)*17)}
            }
        }
        let raw=max(0,min(1,(now-m.begin-m.delay)/max(0.1,m.travel)))
        var ground:CGPoint,height:CGFloat=0,fast=false
        if raw==0,let source=m.sourceID,let node=markers[source] {ground=node.position;launch=nil}
        else if raw==1,let receiver=m.receiverID,let node=markers[receiver] {ground=node.position}
        else {
            // The ball leaves the passer's drawn marker and lands on the receiver's, so it
            // never jumps at either end of a pass. Long balls rise in an arc (the ball
            // grows and its shadow stays on the grass); fast ones leave a short trail.
            if launch==nil {launch=m.sourceID.flatMap{markers[$0]?.position} ?? flightStart}
            let from=launch ?? flightStart,to=m.receiverID.flatMap{markers[$0]?.position} ?? flightEnd
            ground=CGPoint(x:from.x+(to.x-from.x)*raw,y:from.y+(to.y-from.y)*raw)
            let length=hypot(to.x-from.x,to.y-from.y)
            if raw>0 && raw<1 {
                height=4*min(36,max(0,(length-120)*0.15))*CGFloat(raw*(1-raw))
                fast=Double(length)/max(0.1,m.travel)>150
            }
        }
        ball.position=CGPoint(x:ground.x,y:ground.y+height)
        ball.setScale(1+height/70)
        shadow.position=ground
        shadow.alpha=1-min(0.6,height/60)
        if fast && playbackRate>0 {
            trail.append(ball.position);if trail.count>8 {trail.removeFirst(trail.count-8)}
            for (i,ghost) in ghosts.enumerated() {
                let k=trail.count-1-(i+1)*2
                ghost.isHidden=k<0
                if k>=0 {ghost.position=trail[k]}
            }
        } else {
            trail.removeAll();for ghost in ghosts {ghost.isHidden=true}
        }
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
