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
    private var playerPaths:[(node:SKNode,from:CGPoint,dx:CGFloat,dy:CGFloat)]=[]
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
    func receive(_ game:LiveGame,rate:Double=1){
        let previous=movement
        movement=game.motion;elapsed=game.elapsed;stamp=ProcessInfo.processInfo.systemUptime;playbackRate=game.phase=="playing" ? rate:0
        let colors=game.teams.map(\.kit)
        if kits != colors{players.removeAllChildren();markers.removeAll();shirtByPlayer.removeAll();shirtTextures.removeAll();kits=colors}
        let ids=Set(game.motion.to.map(\.id))
        for id in Array(markers.keys) where !ids.contains(id){markers.removeValue(forKey:id)?.removeFromParent();shirtByPlayer[id]=nil}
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
        let m=game.motion
        // Clock updates within one movement keep its paths: only a new movement (or a
        // changed set of markers) sets them up again.
        let fresh=previous?.begin != m.begin || previous?.end != m.end || playerPaths.count != min(m.from.count,m.to.count)
            || zip(playerPaths,m.to).contains{path,b in markers[b.id] !== path.node}
        let duration=max(0.01,m.end-m.begin)
        if fresh {
            // Each marker continues from where it is drawn, so an update that arrives
            // late or early never makes it jump; it covers the rest of the movement.
            anchor=max(0,min(0.95,(elapsed-m.begin)/duration))
            playerPaths=zip(m.from,m.to).compactMap{a,b in
                guard let node=markers[b.id] else{return nil}
                let source=pt(a.x,a.y),to=pt(b.x,b.y)
                let drawn=node.position != .zero ? node.position:nil
                let from=drawn ?? CGPoint(x:source.x+(to.x-source.x)*anchor,y:source.y+(to.y-source.y)*anchor)
                return (node,from,to.x-from.x,to.y-from.y)
            }
            func marker(_ id:String?,at second:Double)->CGPoint? {
                guard let id,let node=markers[id],let path=playerPaths.first(where:{$0.node===node}) else{return nil}
                let u=CGFloat(local(second/duration))
                return CGPoint(x:path.from.x+path.dx*u,y:path.from.y+path.dy*u)
            }
            flightStart=marker(m.sourceID,at:m.delay) ?? pt(m.ballFrom.x,m.ballFrom.y)
            flightEnd=marker(m.receiverID,at:m.delay+m.travel) ?? pt(m.ballTo.x,m.ballTo.y)
        }
        render(at:elapsed)
    }
    /// Progress through the part of the movement still to be drawn.
    private func local(_ progress:Double)->Double {
        max(0,min(1,(progress-anchor)/max(0.05,1-anchor)))
    }
    override func update(_ currentTime:TimeInterval){
        if playbackRate>0 {render(at:elapsed+max(0,ProcessInfo.processInfo.systemUptime-stamp)*playbackRate)}
    }
    private func render(at now:Double){
        guard let m=movement else{return}
        // Constant speed through a movement: easing in and out of every short
        // movement made players stop and start several times a second.
        let t=CGFloat(local((now-m.begin)/max(0.01,m.end-m.begin)))
        for path in playerPaths {path.node.position=CGPoint(x:path.from.x+path.dx*t,y:path.from.y+path.dy*t)}
        let raw=max(0,min(1,(now-m.begin-m.delay)/max(0.1,m.travel)))
        if raw==0,let source=m.sourceID,let node=markers[source] {ball.position=node.position;return}
        if raw==1,let receiver=m.receiverID,let node=markers[receiver] {ball.position=node.position;return}
        ball.position=CGPoint(x:flightStart.x+(flightEnd.x-flightStart.x)*raw,y:flightStart.y+(flightEnd.y-flightStart.y)*raw)
    }
}
@MainActor private final class PitchOwner:ObservableObject{let scene=PitchScene()}
struct PitchView:View{
    let game:LiveGame
    var rate:Double=1
    @EnvironmentObject var league:LeagueStore
    @StateObject private var renderer=PitchOwner()
    var body:some View{
        // Players only move while the match is playing; at half-time and full time
        // the pitch is still, so it redraws a few times a second instead of 60.
        SpriteView(scene:renderer.scene,preferredFramesPerSecond:rate==0 || game.phase != "playing" ? 5:60)
            .aspectRatio(660/438.0,contentMode:.fit).clipShape(RoundedRectangle(cornerRadius:12))
            .onAppear{renderer.scene.receive(game,rate:rate)}
            .onChange(of:game.elapsed){_,_ in renderer.scene.receive(game,rate:rate)}
            .onChange(of:rate){_,_ in renderer.scene.receive(game,rate:rate)}
            .accessibilityLabel(Text(league.tr("比赛球场","Match pitch","試合ピッチ")))
            .accessibilityValue(Text("\(game.teams[0].club) \(game.score[0]), \(game.teams[1].club) \(game.score[1])"))
    }
}

