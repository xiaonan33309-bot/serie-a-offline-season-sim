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
    override init(){super.init(size:CGSize(width:660,height:438));scaleMode = .aspectFit;backgroundColor=UIColor(red:0.09,green:0.29,blue:0.21,alpha:1);addChild(field);addChild(players);ball.zPosition=4;ball.fillColor = .white;ball.strokeColor = .black;ball.lineWidth=1.5;addChild(ball);drawField();dressBall();addChild(effects);lens.position=home;addChild(lens);camera=lens}
    private let effects=PitchEffects(size:CGSize(width:660,height:438)),lens=SKCameraNode()
    private let home=CGPoint(x:330,y:219)
    /// Words shouted over the pitch, in the app's language.
    var shouts:[PitchCue:String]=[:]
    /// Reduce Motion: no camera moves, shaking or sparks.
    var calm=false
    private var latestEvent:Int?
    private var shake:CGFloat=0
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
        react(to:game)
    }
    /// New events of a match being watched light up the pitch; opening a match, catching up
    /// after the background and replays stay quiet.
    private func react(to game:LiveGame){
        guard let newest=game.events.first?.id else{latestEvent=nil;return}
        defer{latestEvent=newest}
        guard lookup==nil,playbackRate>0,let seen=latestEvent,newest>seen,newest-seen<=6 else{return}
        for event in game.events.reversed() where event.id>seen {
            guard let cue=PitchCue(event) else{continue}
            let m=game.motion,ours=m.sourceID==event.a
            let color=UIColor(rgb:kits.indices.contains(event.side) ? kits[event.side]:"FFFFFF")
            let end=pt(m.ballTo.x,m.ballTo.y)
            switch cue {
            case .goal:
                let side=event.kind=="ownGoal" ? 1-event.side:event.side
                let right=(side==0)==(game.half==1)
                effects.goal(at:pt(right ? 105:0,34),color:UIColor(rgb:kits.indices.contains(side) ? kits[side]:"FFFFFF"),text:shouts[.goal] ?? "GOAL!",calm:calm)
                if !calm {shake=9}
            case .save:
                effects.save(at:end,text:shouts[.save] ?? "",calm:calm);if !calm {shake=4}
            case .miss:effects.miss(at:end,text:shouts[.miss] ?? "",calm:calm)
            // At high speed the next movement may already have begun: no ribbon on the wrong pass.
            case .pass:if ours {effects.pass(from:pt(m.ballFrom.x,m.ballFrom.y),to:end,color:color,calm:calm)}
            case .takeOn:if ours {effects.takeOn(at:ball.position,color:color,calm:calm)}
            }
        }
    }
    /// The boards glow and the camera leans in while the ball is close to a goal.
    private func follow(_ ground:CGPoint,step:TimeInterval){
        let x=(ground.x-15)/6,near=min(x,105-x),level=playbackRate>0 ? max(0,min(1,(26-near)/14)):0
        if let id=movement?.receiverID ?? movement?.sourceID,let side=shirtByPlayer[id]?.side,kits.indices.contains(side){
            effects.danger(level,color:UIColor(rgb:kits[side]))
        }
        guard !calm,step>0 else{if playbackRate==0 || calm {lens.position=home;lens.setScale(1)};return}
        let ease=CGFloat(1-exp(-step*1.6)),scale=lens.xScale+((1-0.2*level)-lens.xScale)*ease
        lens.setScale(scale)
        // The view never leaves the grass.
        let roomX=330*(1-scale),roomY=219*(1-scale)
        let aim=CGPoint(x:max(330-roomX,min(330+roomX,ground.x)),y:max(219-roomY,min(219+roomY,ground.y)))
        let now=CGPoint(x:max(330-roomX,min(330+roomX,lens.position.x+(aim.x-lens.position.x)*ease)),
                        y:max(219-roomY,min(219+roomY,lens.position.y+(aim.y-lens.position.y)*ease)))
        lens.position=now
        if shake>0.3 {
            lens.position=CGPoint(x:now.x+CGFloat.random(in:-shake...shake),y:now.y+CGFloat.random(in:-shake...shake))
            shake*=CGFloat(exp(-step*5))
        }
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
            let share=receives ? CGFloat(max(0.2,catchAt)):1
            let span=remaining*Double(share)
            let chord=CGVector(dx:to.x-from.x,dy:to.y-from.y),length=hypot(chord.dx,chord.dy)
            var leave=running[b.id].map{CGVector(dx:$0.dx*CGFloat(span),dy:$0.dy*CGFloat(span))} ?? chord
            // A short run cannot carry a long sprint into it: cap the start speed so the
            // curve never loops past its end point.
            let cap=1.5*length+6,size=hypot(leave.dx,leave.dy)
            if size>cap {leave=CGVector(dx:leave.dx*cap/size,dy:leave.dy*cap/size)}
            let arrive=receives ? CGVector(dx:chord.dx*0.3,dy:chord.dy*0.3):chord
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
    /// One kick of a player running with the ball: it rolls on ahead of him, slows, and is kicked
    /// again only when he has caught up with it.
    private struct Touch {let id:String,from,to:CGPoint,begin,span:Double}
    private var touch:Touch?
    /// Where the ball was last drawn on the grass.
    private var rolling = CGPoint.zero
    private func dribble(_ id:String,_ node:SKNode,at now:Double)->CGPoint {
        let body=node.position,rate=max(1,playbackRate),run=velocities[id] ?? .zero
        // Points per match second; one metre is six points.
        let vx=run.dx/CGFloat(rate),vy=run.dy/CGFloat(rate),pace=hypot(vx,vy)
        func gap(_ p:CGPoint)->CGFloat {hypot(p.x-body.x,p.y-body.y)}
        var from=gap(rolling)<34 ? rolling:CGPoint(x:body.x+9,y:body.y-8)
        if let kick=touch,kick.id==id {
            let u=(now-kick.begin)/kick.span,k=CGFloat(1-pow(1-max(0,min(1,u)),2))
            from=CGPoint(x:kick.from.x+(kick.to.x-kick.from.x)*k,y:kick.from.y+(kick.to.y-kick.from.y)*k)
            let far=gap(from)
            if u>=0,far<34 {
                // Still rolling, not caught yet, or standing over it.
                if u<1 || (far>16 && u<1.7) || (pace<5 && far<22) {return from}
            }else if far>=34 {from=CGPoint(x:body.x+9,y:body.y-8)}
        }
        guard playbackRate>0 else{touch=nil;return from}
        // Fast playback takes longer strides, so every kick can still be seen.
        let span=max(0.8,0.3*rate),reach=CGFloat(span)
        let to=pace<5 ? from:CGPoint(x:body.x+vx*reach+vx/pace*13,y:body.y+vy*reach+vy/pace*13)
        touch=Touch(id:id,from:from,to:to,begin:now,span:span)
        return from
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
        if raw==0 || m.sourceID==m.receiverID,let source=m.sourceID,let node=markers[source] {ground=dribble(source,node,at:now);launch=nil}
        else if raw==1,let receiver=m.receiverID,let node=markers[receiver] {ground=dribble(receiver,node,at:now)}
        else {
            // The ball leaves the passer's drawn marker and lands on the receiver's, so it
            // never jumps at either end of a pass. Long balls rise in an arc (the ball
            // grows and its shadow stays on the grass); fast ones leave a short trail.
            if launch==nil {launch=touch==nil ? m.sourceID.flatMap{markers[$0]?.position} ?? flightStart:rolling;touch=nil}
            let from=launch ?? flightStart
            // He takes it on the near side, a step in front of him.
            let to=m.receiverID.flatMap{markers[$0]?.position}.map{body->CGPoint in
                let dx=from.x-body.x,dy=from.y-body.y,far=max(1,hypot(dx,dy)),near=min(12,far)
                return CGPoint(x:body.x+dx/far*near,y:body.y+dy/far*near)
            } ?? flightEnd
            ground=CGPoint(x:from.x+(to.x-from.x)*raw,y:from.y+(to.y-from.y)*raw)
            let length=hypot(to.x-from.x,to.y-from.y)
            if raw>0 && raw<1 {
                height=4*min(36,max(0,(length-120)*0.15))*CGFloat(raw*(1-raw))
                fast=Double(length)/max(0.1,m.travel)>150
            }
        }
        rolling=ground
        ball.position=CGPoint(x:ground.x,y:ground.y+height)
        ball.setScale(1+height/70)
        shadow.position=ground
        shadow.alpha=1-min(0.6,height/60)
        follow(ground,step:step)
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
private extension UIColor {
    convenience init(rgb:String){
        let value=Int(rgb,radix:16) ?? 0xFFFFFF
        self.init(red:CGFloat((value>>16)&255)/255,green:CGFloat((value>>8)&255)/255,blue:CGFloat(value&255)/255,alpha:1)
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
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var body:some View{
        // Players only move while the match is playing; at half-time and full time
        // the pitch is still, so it redraws a few times a second instead of 60.
        SpriteView(scene:renderer.scene,preferredFramesPerSecond:rate==0 || game.phase != "playing" ? 5:60)
            .aspectRatio(660/438.0,contentMode:.fit).clipShape(RoundedRectangle(cornerRadius:12))
            .onAppear{
                renderer.scene.calm=reduceMotion
                renderer.scene.shouts=[.goal:league.tr("进球！","GOAL!","ゴール！"),.save:league.tr("惊险扑救！","WHAT A SAVE!","ビッグセーブ！"),
                                       .miss:league.tr("错失良机！","BIG CHANCE MISSED!","決定機を逃す！")]
                renderer.scene.receive(game,rate:rate,lookup:lookup)
            }
            .onChange(of:reduceMotion){_,value in renderer.scene.calm=value}
            .onChange(of:game.elapsed){_,_ in renderer.scene.receive(game,rate:rate,lookup:lookup)}
            .onChange(of:rate){_,_ in renderer.scene.receive(game,rate:rate,lookup:lookup)}
            .accessibilityLabel(Text(league.tr("比赛球场","Match pitch","試合ピッチ")))
            .accessibilityValue(Text("\(game.teams[0].club) \(game.score[0]), \(game.teams[1].club) \(game.score[1])"))
    }
}
