import SwiftUI
import UIKit

/// The event cursor follows the engine's revealed log. Opening a checkpoint shows its
/// latest incident in place. Only events witnessed since that snapshot enter the queue.
struct MatchMomentCursor {
    private var latestID: Int?

    mutating func read(_ events: [MatchEvent], reset: Bool = false) -> (animated: Bool, events: [MatchEvent]) {
        let previous = reset ? nil : latestID
        guard let newest = events.first else { latestID=nil; return (false, []) }
        latestID = newest.id
        let continuous = previous.map { $0 <= newest.id && $0 >= (events.last?.id ?? newest.id)-1 } ?? false
        let fresh = events.reversed().filter { !continuous || $0.id > (previous ?? -1) }
        let important = fresh.filter { $0.kind=="kickoff" && $0.id==0 || ["goal","ownGoal","yellow","red","sub","injury","addedTime","half","second","full"].contains($0.kind) || PitchCue($0) == .save || PitchCue($0) == .miss }
        // The yellow immediately preceding a second-yellow dismissal has one combined graphic.
        let merged = important.enumerated().compactMap { index, event -> MatchEvent? in
            if event.kind=="yellow", index+1<important.count {
                let next=important[index+1]
                if next.kind=="red" && next.reason=="secondYellow" && next.a==event.a && next.time==event.time {return nil}
            }
            // One injury graphic also identifies an immediate replacement at this stoppage.
            if event.kind=="sub",events.contains(where:{ $0.kind=="injury" && $0.reason != "continues" && $0.a==event.a && $0.side==event.side && $0.time==event.time }) {return nil}
            return event
        }
        return (continuous, continuous ? merged : Array(merged.suffix(1)))
    }

    static func result(score: [Int], managedSide: Int?) -> String {
        guard let side=managedSide, (0...1).contains(side), score.count==2 else{return "full"}
        if score[side]==score[1-side] {return "draw"}
        return score[side]>score[1-side] ? "win":"loss"
    }
}

struct MatchScoreboard: View {
    @EnvironmentObject private var league: LeagueStore
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @ScaledMetric(relativeTo:.title) private var scoreSize:CGFloat = 34
    let home, away:String
    let score:[Int]?
    let clock, state:String
    /// The closing minutes of a match still open: the clock turns amber.
    var tense=false

    var body:some View {
        VStack(alignment:.leading,spacing:4) {
            HStack(spacing:8) {
                Text(state).font(.caption.weight(.semibold)).foregroundStyle(Ink.leaf)
                Spacer()
                Text(clock).font(.subheadline.bold().monospacedDigit()).foregroundStyle(tense ? Color(hex:"FFB74D"):.white)
            }
            if typeSize.isAccessibilitySize {
                ForEach(0..<2,id:\.self){ side in
                    HStack{
                        team(side,align:.leading)
                        Spacer()
                        Text(value(side)).font(.title.bold().monospacedDigit())
                    }
                }
            } else {
                HStack(alignment:.center,spacing:7) {
                    team(0,align:.leading).frame(maxWidth:.infinity,alignment:.leading)
                    HStack(spacing:5){
                        Text(value(0)); Text("–").foregroundStyle(Ink.leaf); Text(value(1))
                    }.font(.system(size:scoreSize,weight:.heavy,design:.rounded)).monospacedDigit().fixedSize()
                        .contentTransition(.numericText()).animation(.snappy,value:score)
                        .phaseAnimator([1.0,1.4,1.0],trigger:score){view,size in view.scaleEffect(reduceMotion ? 1:size)} animation:{_ in .spring(duration:0.35,bounce:0.5)}
                    team(1,align:.trailing).frame(maxWidth:.infinity,alignment:.trailing)
                }
            }
        }.padding(.horizontal,13).padding(.vertical,9).foregroundStyle(.white)
            .background(LinearGradient(colors:[Color(hex:"174B3C"),Color(hex:"102E29")],
                                       startPoint:.topLeading,endPoint:.bottomTrailing),in:RoundedRectangle(cornerRadius:15))
            .overlay{RoundedRectangle(cornerRadius:15).strokeBorder(.white.opacity(0.18),lineWidth:1)}
            .accessibilityElement(children:.ignore)
            .accessibilityLabel([state,clock,league.tr("主队","Home","ホーム"),home,value(0),
                                 league.tr("客队","Away","アウェイ"),away,value(1)].joined(separator:", "))
    }
    private func value(_ side:Int)->String{
        guard let score,score.indices.contains(side) else{return "—"}
        return String(score[side])
    }
    private func team(_ side:Int,align:HorizontalAlignment)->some View{
        Text(side==0 ? home:away).font(.headline).multilineTextAlignment(align == .leading ? .leading:.trailing)
            .fixedSize(horizontal:false,vertical:true)
    }
}

struct MatchPresentation: View {
    let game: LiveGame
    @StateObject private var film=FilmStage()
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var phase
    @State private var goal: MatchEvent?
    var body: some View {
        VStack(spacing: 0) {
            PitchView(game:game,rate:game.speed ?? 1).modifier(FilmOverlay(stage:film))
            MatchMomentStrip(game:game).id(game.fixture)
        }
        .onAppear{if !reduceMotion {film.prepare()}}
        .onChange(of:game.motion.begin,initial:true){_,_ in film.note(game.motion)}
        .onChange(of:game.events.first?.id){old,_ in replay(since:old)}
        .onChange(of:phase){_,now in
            if now == .active {if !reduceMotion {film.prepare()}} else {goal=nil;film.stop()}
        }
        .task(id:goal?.id){
            // The celebration on the pitch comes first, then the film.
            guard let shot=goal else{return}
            do {try await Task.sleep(for:.milliseconds(1300))}catch{return}
            film.show(shot,kits:game.teams.map(\.kit),build:(game.speed ?? 1)<=4)
        }
    }

    /// Goals fill the pitch while play is stopped; a big save or miss plays in a corner. At the
    /// highest speed the match does not wait for either.
    private func replay(since old:Int?) {
        let speed=game.speed ?? 1
        guard let old,phase == .active,!reduceMotion,speed<16 else{return}
        film.note(game.motion)
        let fresh=game.events.filter{$0.id>old}
        guard fresh.count<20 else{return}
        if let shot=fresh.first(where:{PitchCue($0) == .goal}) {
            film.stop();goal=shot
        }else if speed<=4,let shot=fresh.first(where:{[.save,.miss].contains(PitchCue($0))}) {
            film.show(shot,kits:game.teams.map(\.kit),build:false,small:true)
        }
    }
}

private struct MatchMomentStrip: View {
    let game: LiveGame
    @EnvironmentObject private var league: LeagueStore
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var phase
    @State private var cursor=MatchMomentCursor()
    @State private var current: MatchEvent?
    @State private var pending: [MatchEvent]=[]
    @State private var playing=false
    @State private var generation=0
    @State private var resumeElapsed: Double?

    var body: some View {
        VStack(alignment:.leading,spacing:0) {
            if let event=current {
                let item=description(for:event)
                HStack(spacing:12) {
                    if let art=item.art {
                        MomentSprite(name:art,token:event.id,play:playing && !reduceMotion && phase == .active)
                            .frame(width:52,height:52)
                            .accessibilityHidden(true)
                    } else {
                        Image(systemName:item.symbol).font(.title2.weight(.bold))
                            .frame(width:52,height:52).foregroundStyle(Ink.leaf).accessibilityHidden(true)
                    }
                    VStack(alignment:.leading,spacing:3) {
                        HStack(spacing:8) {
                            Text(event.stamp).font(.caption.monospacedDigit()).foregroundStyle(Ink.leaf)
                            Text(item.title).font(.headline.bold()).foregroundStyle(.white)
                        }
                        if !item.detail.isEmpty {Text(item.detail).font(.subheadline).foregroundStyle(.white)}
                    }
                    Spacer(minLength:0)
                }
                .accessibilityElement(children:.combine)
                .padding(.horizontal,12).padding(.vertical,4)
            } else if game.teams.count==2 {
                HStack(alignment:.firstTextBaseline) {
                    ForEach(0..<2,id:\.self){side in
                        if side==1{Spacer()}
                        HStack(spacing:5) {
                            Text(game.teams[side].club).font(.caption.bold()).foregroundStyle(Ink.leaf)
                            Text(game.teams[side].shape).font(.subheadline.monospacedDigit()).foregroundStyle(.white)
                        }
                    }
                }.padding(.horizontal,10).padding(.vertical,6).accessibilityElement(children:.combine)
            }
        }
        .frame(maxWidth:.infinity,alignment:.leading)
        .background(Color(hex:"17382E"),in:RoundedRectangle(cornerRadius:10))
        .onChange(of:game.events.first?.id,initial:true){_,_ in
            guard phase == .active else{return}
            if let start=resumeElapsed,game.elapsed != start {
                resumeElapsed=nil
                if game.elapsed-start>8 {update(reset:true);return}
            }
            update(reset:false)
        }
        .sensoryFeedback(trigger:current?.id){_,_ in
            // Felt only for moments played as they happen, never when a match is opened.
            guard playing,let event=current else{return nil}
            switch event.kind {
            case "goal","ownGoal":return .impact(weight:.heavy,intensity:1)
            case "red":return .warning
            case "save","miss":return .impact(weight:.medium,intensity:0.8)
            default:return nil
            }
        }
        .onChange(of:phase){_,newPhase in
            if newPhase == .active {update(reset:true)}
            else {resumeElapsed=game.elapsed;pending=[];playing=false;generation+=1}
        }
        .task(id:generation){
            guard playing else{return}
            do {try await Task.sleep(for:.milliseconds(2300))}catch{return}
            guard !Task.isCancelled else{return}
            playNext()
        }
    }

    private func update(reset:Bool) {
        let result=cursor.read(game.events,reset:reset)
        if !result.animated {
            current=result.events.last;pending=[];playing=false;generation+=1
        }else if !result.events.isEmpty {
            if let final=result.events.last,final.kind=="full" {
                pending=[final];playNext()
            }else{
                pending.append(contentsOf:result.events)
                if !playing {playNext()}
            }
        }
    }

    private func playNext() {
        guard !pending.isEmpty else{playing=false;return}
        let event=pending.removeFirst()
        current=event;playing=true;generation+=1
        if UIAccessibility.isVoiceOverRunning {
            let item=description(for:event)
            UIAccessibility.post(notification:.announcement,argument:"\(event.stamp) \(item.title) \(item.detail)")
        }
    }

    private struct Caption {
        let title,detail: String
        var art: String?
        var symbol="sportscourt"
    }
    private func description(for event:MatchEvent)->Caption {
        func text(_ zh:String,_ en:String,_ ja:String)->String {league.tr(zh,en,ja)}
        func player(_ id:String?)->String {
            guard let id,let p=game.teams.lazy.compactMap({$0.players.first{$0.id==id}}).first else{return ""}
            return (p.number.map{"#\($0) "} ?? "")+p.name(league.language)
        }
        let team=game.teams.indices.contains(event.side) ? game.teams[event.side].club:""
        let score=game.score.map(String.init).joined(separator:" – ")
        switch event.kind {
        case "full":
            let controlled=game.controlled
            let managed=game.teams.indices.contains(controlled) && game.teams[controlled].club==league.clubID
            let result=MatchMomentCursor.result(score:game.score,managedSide:managed ? controlled:nil)
            let details=game.teams.count==2 ? "\(game.teams[0].club)  \(score)  \(game.teams[1].club)":score
            switch result {
            case "win":return Caption(title:text("胜利","Victory","勝利"),detail:details,art:"win")
            case "loss":return Caption(title:text("失利","Defeat","敗戦"),detail:details,art:"loss")
            case "draw":return Caption(title:text("平局","Draw","引き分け"),detail:details,art:"draw")
            default:return Caption(title:text("全场结束","Full-time","試合終了"),detail:details,symbol:"flag.checkered")
            }
        case "yellow":return Caption(title:text("黄牌","Yellow card","イエローカード"),detail:team+"  "+player(event.a),art:"yellow")
        case "injury":
            if event.reason=="continues" {
                return Caption(title:text("模拟受伤 · 继续比赛","Simulated injury · plays on","シミュレーション内で負傷・続行"),detail:player(event.a),art:"injury")
            }
            let replacement=game.events.first{$0.kind=="sub" && $0.a==event.a && $0.side==event.side && $0.time==event.time}
            var detail=player(event.a)
            if let replacement {detail+="\n"+text("换上 ","Replaced by ","交代出場 ")+player(replacement.b)}
            else if ["noSubstitutions","noWindow","noReplacement"].contains(event.reason ?? "") {
                detail+=" · "+text("少一人作战","Playing short","数的不利で続行")
            }
            return Caption(title:text("模拟伤退","Simulated injury · off","シミュレーション内の負傷離脱"),detail:detail,art:"injuryOff")
        case "red":
            let second=event.reason=="secondYellow"
            return Caption(title:second ? text("两黄变红","Second yellow · sent off","警告2回で退場"):text("红牌罚下","Red card","退場"),
                           detail:team+"  "+player(event.a),art:second ? "secondYellow":"red")
        case "save":return Caption(title:text("惊险扑救","What a save","ビッグセーブ"),detail:player(event.b)+"  "+text("射门 ","Shot by ","シュート ")+player(event.a),symbol:"hand.raised.fill")
        case "miss":return Caption(title:text("错失良机","Big chance missed","決定機を逃す"),detail:team+"  "+player(event.a),symbol:"exclamationmark.triangle.fill")
        case "ownGoal":
            let credited = game.teams.indices.contains(1-event.side) ? game.teams[1-event.side].club : ""
            return Caption(title:credited+"  "+text("进球","Goal","ゴール"),detail:player(event.a)+" · "+text("乌龙球","Own goal","オウンゴール"),art:"goal")
        case "goal":
            return Caption(title:text("进球","Goal","ゴール"),detail:team+"  "+player(event.a),art:"goal")
        case "sub":
            return Caption(title:text("换人","Substitution","選手交代")+"  "+team,
                           detail:text("上场 ","On ","入 ")+player(event.b)+"\n"+text("下场 ","Off ","出 ")+player(event.a),art:"sub")
        case "addedTime":
            let n=event.minimum ?? ((game.added ?? 0)/60)
            return Caption(title:text("伤停补时","Added time","アディショナルタイム"),detail:text("至少 \(n) 分钟","At least \(n) min","最少 \(n) 分"),symbol:"timer")
        case "half":return Caption(title:text("中场休息","Half-time","ハーフタイム"),detail:score,symbol:"pause.circle")
        case "kickoff":return Caption(title:text("开球","Kick-off","キックオフ"),detail:team+"  "+player(event.a),symbol:"soccerball")
        default:return Caption(title:text("下半场开始","Second half","後半開始"),detail:"",symbol:"play.circle")
        }
    }
}

/// A 5 × 4 transparent sprite sheet is played once by Core Animation. No per-frame
/// image decoding, SwiftUI state updates or background animation timer is necessary.
private struct MomentSprite: UIViewRepresentable {
    let name:String
    let token:Int
    let play:Bool

    final class Surface:UIView {
        var key:String?
    }
    func makeUIView(context:Context)->Surface {
        let surface=Surface()
        surface.isUserInteractionEnabled=false
        surface.clipsToBounds=true
        surface.layer.contentsGravity = .resize
        return surface
    }
    func updateUIView(_ surface:Surface,context:Context) {
        let key="\(name):\(token):\(play)"
        guard surface.key != key else{return}
        surface.key=key
        let layer=surface.layer
        let frames=(0..<20).map{n in CGRect(x:CGFloat(n%5)/5,y:CGFloat(n/5)/4,width:1.0/5,height:1.0/4)}
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        layer.removeAnimation(forKey:"moment")
        layer.contents=UIImage(named:"Moment-"+name)?.cgImage
        layer.contentsRect=frames[19]
        if play {
            let animation=CAKeyframeAnimation(keyPath:"contentsRect")
            animation.values=frames.map{NSValue(cgRect:$0)}
            animation.keyTimes=(0..<20).map{NSNumber(value:Double($0)/19)}
            animation.calculationMode = .discrete
            animation.duration=0.95
            layer.add(animation,forKey:"moment")
        }
        CATransaction.commit()
    }
}
