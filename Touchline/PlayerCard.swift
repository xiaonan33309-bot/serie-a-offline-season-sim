import SwiftUI

// MARK: - Card data

/// Rarity of a player's card, from the overall rating.
enum CardTier {
    case bronze, silver, gold, elite
    init(_ overall:Int?) {
        switch overall ?? 0 {
        case 85...: self = .elite
        case 78..<85: self = .gold
        case 70..<78: self = .silver
        default: self = .bronze
        }
    }
    /// Top-left to bottom-right base of the card face.
    var base:[Color] {
        switch self {
        case .elite: return [Color(hex:"2B1E4A"),Color(hex:"14102A"),Color(hex:"3B2559")]
        case .gold: return [Color(hex:"FBE7A1"),Color(hex:"E2B650"),Color(hex:"A77722")]
        case .silver: return [Color(hex:"F4F7F8"),Color(hex:"C9D2D7"),Color(hex:"8E9BA3")]
        case .bronze: return [Color(hex:"F1C8A0"),Color(hex:"C98955"),Color(hex:"7E4D2B")]
        }
    }
    /// Text on the card.
    var ink:Color {
        switch self {
        case .elite: return Color(hex:"F8E7B2")
        case .gold: return Color(hex:"3A2905")
        case .silver: return Color(hex:"1D2A31")
        case .bronze: return Color(hex:"2C190A")
        }
    }
    /// Bevel and highlights.
    var edge:Color {
        switch self {
        case .elite: return Color(hex:"E7C266")
        case .gold: return Color(hex:"FFF3C4")
        case .silver: return Color.white
        case .bronze: return Color(hex:"FFDDBB")
        }
    }
    /// The side of the card, seen when it tilts.
    var side:Color {
        switch self {
        case .elite: return Color(hex:"0B0818")
        case .gold: return Color(hex:"6E4C12")
        case .silver: return Color(hex:"5D6A72")
        case .bronze: return Color(hex:"53311A")
        }
    }
    @MainActor func title(_ l:LeagueStore)->String {
        switch self {
        case .elite: return l.tr("巨星","Elite","エリート")
        case .gold: return l.tr("金卡","Gold","ゴールド")
        case .silver: return l.tr("银卡","Silver","シルバー")
        case .bronze: return l.tr("铜卡","Bronze","ブロンズ")
        }
    }
}

/// The ratings' detailed roles: GK, CB, FB, DF, DM, CM, AM, W, ST, FW.
/// Each role leads with the attributes that decide that job, so a centre-back's
/// card and a winger's card show different abilities.
enum CardRole {
    static func code(_ group:String?,fallback role:String)->String {
        let g=group ?? role
        return g=="MF" ? "CM" : (g.isEmpty || g=="UNK" ? "–" : g)
    }
    @MainActor static func name(_ code:String,_ l:LeagueStore)->String {
        switch code {
        case "GK": return l.tr("门将","Goalkeeper","ゴールキーパー")
        case "CB": return l.tr("中后卫","Centre-back","センターバック")
        case "FB": return l.tr("边后卫","Full-back","サイドバック")
        case "DF": return l.tr("后卫","Defender","ディフェンダー")
        case "DM": return l.tr("后腰","Defensive midfielder","守備的MF")
        case "CM": return l.tr("中场","Central midfielder","セントラルMF")
        case "AM": return l.tr("前腰","Attacking midfielder","攻撃的MF")
        case "W": return l.tr("边锋","Winger","ウイング")
        case "ST": return l.tr("中锋","Striker","センターフォワード")
        case "FW": return l.tr("前锋","Forward","フォワード")
        default: return l.tr("位置未知","Position unknown","ポジション不明")
        }
    }
    /// The six attributes on the face of the card, most important first.
    static func faceKeys(_ code:String)->[String] {
        switch code {
        case "GK": return ["reflexes","handling","positioning","aerial","distribution","experience"]
        case "CB": return ["tackling","positioning","aerial","heading","passing","pace"]
        case "FB": return ["pace","crossing","tackling","stamina","positioning","dribbling"]
        case "DF": return ["tackling","positioning","aerial","pace","passing","stamina"]
        case "DM": return ["tackling","positioning","passing","stamina","vision","aerial"]
        case "AM": return ["vision","passing","dribbling","finishing","crossing","pace"]
        case "W": return ["pace","dribbling","crossing","finishing","passing","stamina"]
        case "ST": return ["finishing","heading","aerial","dribbling","pace","experience"]
        case "FW": return ["finishing","dribbling","pace","heading","passing","vision"]
        default: return ["passing","vision","stamina","dribbling","tackling","finishing"]
        }
    }
    static let allKeys=["finishing","heading","dribbling","passing","vision","crossing","tackling","positioning","aerial",
                        "pace","stamina","discipline","experience","reflexes","handling","distribution"]  // The finer skills are listed in the rating section below the card.
    @MainActor static func label(_ key:String,_ l:LeagueStore)->String {
        switch key {
        case "finishing": return l.tr("射门","Finishing","決定力")
        case "heading": return l.tr("头球","Heading","ヘディング")
        case "dribbling": return l.tr("盘带","Dribbling","ドリブル")
        case "passing": return l.tr("传球","Passing","パス")
        case "vision": return l.tr("视野","Vision","視野")
        case "crossing": return l.tr("传中","Crossing","クロス")
        case "tackling": return l.tr("抢断","Tackling","タックル")
        case "positioning": return l.tr("站位","Positioning","ポジショニング")
        case "aerial": return l.tr("制空","Aerial","空中戦")
        case "pace": return l.tr("速度","Pace","スピード")
        case "stamina": return l.tr("体能","Stamina","スタミナ")
        case "discipline": return l.tr("纪律","Discipline","規律")
        case "experience": return l.tr("经验","Experience","経験")
        case "reflexes": return l.tr("反应","Reflexes","反応")
        case "handling": return l.tr("手型","Handling","キャッチ")
        case "distribution": return l.tr("出球","Distribution","配球")
        case "longShots": return l.tr("远射","Long shots","ミドル")
        case "power": return l.tr("力量","Shot power","シュート力")
        case "technique": return l.tr("技术","Technique","テクニック")
        case "freeKicks": return l.tr("任意球","Free kicks","FK")
        case "penalties": return l.tr("点球","Penalties","PK")
        case "longPassing": return l.tr("长传","Long passing","ロングパス")
        case "marking": return l.tr("盯人","Marking","マーク")
        case "interceptions": return l.tr("拦截","Interceptions","インターセプト")
        case "blocking": return l.tr("封堵","Blocking","ブロック")
        case "strength": return l.tr("对抗","Strength","フィジカル")
        case "sliding": return l.tr("滑铲","Sliding tackle","スライディング")
        case "recovery": return l.tr("回追","Recovery","戻り")
        case "diving": return l.tr("扑救","Diving","ダイビング")
        case "oneOnOne": return l.tr("单刀","One-on-ones","1対1")
        case "sweeping": return l.tr("出击","Sweeping","飛び出し")
        case "commanding": return l.tr("控区","Command of area","エリア支配")
        case "kicking": return l.tr("开球","Kicking","キック")
        default: return key
        }
    }
    /// Short face label: two characters in Chinese, three letters in English.
    @MainActor static func short(_ key:String,_ l:LeagueStore)->String {
        let en:[String:String]=["finishing":"FIN","heading":"HEA","dribbling":"DRI","passing":"PAS","vision":"VIS","crossing":"CRO",
            "tackling":"TAC","positioning":"POS","aerial":"AER","pace":"PAC","stamina":"STA","discipline":"DSC","experience":"EXP",
            "reflexes":"REF","handling":"HAN","distribution":"DST","longShots":"LSH","power":"POW","technique":"TEC","freeKicks":"FK",
            "penalties":"PEN","longPassing":"LPA","marking":"MAR","interceptions":"INT","blocking":"BLK","strength":"STR","sliding":"SLI",
            "recovery":"REC","diving":"DIV","oneOnOne":"1V1","sweeping":"SWP","commanding":"CMD","kicking":"KIC"]
        if l.language.resolved == .en || l.language.usesCatalog { return en[key] ?? key }
        return label(key,l)
    }
}

extension PlayerCountry {
    var flag:String? {
        guard let iso2,iso2.count==2 else {return nil}
        let scalars=iso2.uppercased().unicodeScalars.compactMap{UnicodeScalar(127397+$0.value)}
        return scalars.count==2 ? String(String.UnicodeScalarView(scalars)) : nil
    }
}

/// What the card shows about one player.
struct PlayerCardModel {
    let name:String
    let number:Int?
    let rating:PlayerRating?
    let code:String
    let club:Club?
    let flag:String?
    let facts:[String]
    var tier:CardTier {CardTier(rating?.overall)}
    var measured:Set<String> {Set(rating?.measured ?? [])}
    var faceKeys:[String] {
        guard let attrs=rating?.attrs else {return []}
        return CardRole.faceKeys(code).filter{attrs[$0] != nil}
    }
    func value(_ key:String)->Int? {rating?.attrs[key]}
    func text(_ key:String)->String {
        guard let v=value(key) else {return "–"}
        return (measured.contains(key) ? "" : "≈")+String(v)
    }

    @MainActor init(_ p:Player,l:LeagueStore,age:Int?=nil) {
        name=p.name(l.language)
        number=p.number
        rating=p.ratings
        code=CardRole.code(p.ratings?.group,fallback:p.role)
        club=l.club(p.club)
        let entry=p.qid.flatMap{PlayerBiographies.bundled?.byPlayer[$0]}
        let profile=p.ratings?.profile
        let country=p.countries?.sportCountries.first ?? p.countries?.citizenships.first ?? p.providerNationality
            ?? (entry?.sportCountries ?? entry?.citizenships)?.first.flatMap{PlayerBiographies.bundled?.labels[$0]} ?? profile?.country
        flag=country?.flag
        var facts:[String]=[]
        if let age {facts.append(l.tr("\(age) 岁","Age \(age)","\(age)歳"))}
        if let cm=entry?.heightCm ?? profile?.heightCm {facts.append("\(cm) cm")}
        if let foot=entry?.foot ?? profile?.foot {
            let feet=["left":l.tr("左脚","Left foot","左足"),"right":l.tr("右脚","Right foot","右足"),"both":l.tr("双脚","Both feet","両足")]
            if let f=feet[foot] {facts.append(f)}
        }
        self.facts=facts
    }
}

// MARK: - The 3D card

/// A collectible player card. Drag to tilt it, tap to turn it over.
struct PlayerStarCard:View {
    @EnvironmentObject private var l:LeagueStore
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let model:PlayerCardModel
    var width:CGFloat=300
    @State private var drag:CGSize = .zero
    @State private var flipped=false
    @State private var sway=false
    private var height:CGFloat {width*1.46}
    private let maxTilt:Double=16
    private let flipDuration=0.5

    private var tiltX:Double { max(-maxTilt,min(maxTilt,Double(-drag.height)/9)) }
    private var tiltY:Double { max(-maxTilt,min(maxTilt,Double(drag.width)/9)) + (sway && !reduceMotion ? 5 : (reduceMotion ? 0 : -5)) }
    /// -1...1 light direction from the tilt, used for the shine and parallax.
    private var light:CGPoint { CGPoint(x:tiltY/maxTilt,y:-tiltX/maxTilt) }

    var body:some View {
        ZStack {
            // The card's thickness: a darker slab peeking out on the side away from the light.
            RoundedRectangle(cornerRadius:26,style:.continuous).fill(model.tier.side)
                .offset(x:-light.x*5,y:-light.y*5+3)
            // Swap faces halfway through the turn, when the card is edge-on.
            CardFace(model:model,light:light).opacity(flipped ? 0 : 1)
                .animation(.linear(duration:0.01).delay(flipDuration/2),value:flipped)
            CardBack(model:model,light:light).opacity(flipped ? 1 : 0)
                .animation(.linear(duration:0.01).delay(flipDuration/2),value:flipped)
                .rotation3DEffect(.degrees(180),axis:(x:0,y:1,z:0))
        }
        .frame(width:width,height:height)
        .rotation3DEffect(.degrees(flipped ? 180 : 0),axis:(x:0,y:1,z:0),perspective:0.5)
        .rotation3DEffect(.degrees(tiltX),axis:(x:1,y:0,z:0),perspective:0.6)
        .rotation3DEffect(.degrees(tiltY),axis:(x:0,y:1,z:0),perspective:0.6)
        .shadow(color:.black.opacity(0.28),radius:18,x:-light.x*14,y:16-light.y*6)
        .contentShape(Rectangle())
        // Simultaneous, so scrolling the page over the card still works.
        .simultaneousGesture(DragGesture(minimumDistance:4)
            .onChanged{drag=$0.translation}
            .onEnded{_ in withAnimation(.spring(response:0.55,dampingFraction:0.55)){drag = .zero}})
        .onTapGesture { withAnimation(.easeInOut(duration:flipDuration)){flipped.toggle()} }
        .onAppear {
            guard !reduceMotion else {return}
            withAnimation(.easeInOut(duration:3.2).repeatForever(autoreverses:true)){sway=true}
        }
        .accessibilityElement(children:.ignore)
        .accessibilityLabel(accessibilityText)
        .accessibilityHint(l.tr("轻点两下翻面","Double-tap to turn the card over","ダブルタップで裏返す"))
        .accessibilityAddTraits(.isButton)
        .accessibilityAction { withAnimation{flipped.toggle()} }
    }
    private var accessibilityText:String {
        var parts=[model.name,CardRole.name(model.code,l)]
        if let overall=model.rating?.overall {parts.append(l.tr("总评 \(overall)","Overall \(overall)","総合 \(overall)"))}
        let keys=flipped ? CardRole.allKeys.filter{model.value($0) != nil} : model.faceKeys
        parts+=keys.map{CardRole.label($0,l)+" "+model.text($0)}
        return parts.joined(separator:"，")
    }
}

/// Shared card background: base metal, engraved pitch lines, club kit band and bevel.
private struct StarCardSurface:View {
    let tier:CardTier
    let club:Club?
    let light:CGPoint
    var dim=false
    var body:some View {
        let shape=RoundedRectangle(cornerRadius:26,style:.continuous)
        ZStack {
            shape.fill(LinearGradient(colors:tier.base,startPoint:.topLeading,endPoint:.bottomTrailing))
            if dim { shape.fill(.black.opacity(tier == .elite ? 0.25 : 0.12)) }
            PitchEngraving().stroke(tier.ink.opacity(0.09),lineWidth:1.2).padding(18)
            if let club {
                // A diagonal band in the club's home and away colours.
                GeometryReader{g in
                    HStack(spacing:0){
                        Rectangle().fill(Color(hex:club.homeKit))
                        Rectangle().fill(Color(hex:club.awayKit)).frame(width:7)
                    }
                    .frame(width:30,height:g.size.height*1.8)
                    .rotationEffect(.degrees(28))
                    .position(x:g.size.width*0.86,y:g.size.height*0.36)
                    .opacity(0.55)
                }
            }
            // Holographic foil that slides as the card tilts.
            shape.fill(LinearGradient(colors:[.clear,Color(hex:"7FE7FF").opacity(0.35),Color(hex:"FF8AD8").opacity(0.3),
                                              Color(hex:"FFF27A").opacity(0.35),.clear],
                                      startPoint:UnitPoint(x:-0.6+light.x*0.6,y:0),
                                      endPoint:UnitPoint(x:1.2+light.x*0.6,y:1)))
                .blendMode(.overlay)
            // Specular highlight that follows the light.
            shape.fill(RadialGradient(colors:[.white.opacity(0.55),.white.opacity(0)],
                                      center:UnitPoint(x:0.5+light.x*0.45,y:0.3-light.y*0.35),startRadius:4,endRadius:220))
                .blendMode(.softLight)
            shape.strokeBorder(LinearGradient(colors:[tier.edge,tier.edge.opacity(0.2),tier.side.opacity(0.8)],
                                              startPoint:.topLeading,endPoint:.bottomTrailing),lineWidth:3)
            shape.inset(by:9).strokeBorder(tier.ink.opacity(0.22),lineWidth:0.8)
        }
        .clipShape(shape)
    }
}

/// Faint halfway line, centre circle and boxes, engraved into the card.
private struct PitchEngraving:Shape {
    func path(in r:CGRect)->Path {
        var p=Path()
        p.addRect(r)
        p.move(to:CGPoint(x:r.minX,y:r.midY));p.addLine(to:CGPoint(x:r.maxX,y:r.midY))
        let c=r.width*0.2
        p.addEllipse(in:CGRect(x:r.midX-c,y:r.midY-c,width:c*2,height:c*2))
        let bw=r.width*0.56,bh=r.height*0.13
        p.addRect(CGRect(x:r.midX-bw/2,y:r.minY,width:bw,height:bh))
        p.addRect(CGRect(x:r.midX-bw/2,y:r.maxY-bh,width:bw,height:bh))
        return p
    }
}

private struct CardFace:View {
    @EnvironmentObject private var l:LeagueStore
    let model:PlayerCardModel
    let light:CGPoint
    var body:some View {
        let tier=model.tier,ink=tier.ink
        ZStack {
            StarCardSurface(tier:tier,club:model.club,light:light)
            // Big squad number behind the figure.
            Text(model.number.map(String.init) ?? "")
                .font(.system(size:150,weight:.black,design:.rounded)).foregroundStyle(ink.opacity(0.08))
                .offset(x:40+light.x*4,y:-60-light.y*4)
            Image(systemName:"figure.soccer")
                .font(.system(size:120,weight:.regular))
                .foregroundStyle(LinearGradient(colors:[ink.opacity(0.55),ink.opacity(0.18)],startPoint:.top,endPoint:.bottom))
                .offset(x:46+light.x*9,y:-72-light.y*9)
            VStack(spacing:0) {
                HStack(alignment:.top) {
                    VStack(alignment:.leading,spacing:2) {
                        Text(model.rating.map{String($0.overall)} ?? "–")
                            .font(.system(size:58,weight:.black,design:.rounded)).monospacedDigit()
                        Text(model.code).font(.system(size:22,weight:.heavy,design:.rounded))
                        if let flag=model.flag { Text(flag).font(.system(size:26)).padding(.top,4) }
                        if let club=model.club { Crest(club:club,size:34).padding(.top,2) }
                    }
                    .offset(x:light.x*6,y:-light.y*6)
                    Spacer()
                    Text(tier.title(l).uppercased())
                        .font(.system(size:11,weight:.heavy)).tracking(1.2)
                        .padding(.horizontal,8).padding(.vertical,4)
                        .background(ink.opacity(0.12),in:Capsule())
                }
                .padding(.horizontal,22).padding(.top,22)
                Spacer(minLength:0)
                Text(model.name)
                    .font(.system(size:24,weight:.black,design:.rounded))
                    .lineLimit(1).minimumScaleFactor(0.5).padding(.horizontal,20)
                    .offset(x:light.x*3,y:-light.y*3)
                Text(CardRole.name(model.code,l)).font(.system(size:12,weight:.semibold)).opacity(0.75).padding(.top,2)
                Rectangle().fill(ink.opacity(0.3)).frame(height:1).padding(.horizontal,26).padding(.vertical,10)
                faceStats(ink:ink)
                if !model.facts.isEmpty {
                    Text(model.facts.joined(separator:" · ")).font(.system(size:11,weight:.semibold)).opacity(0.7)
                        .padding(.top,10)
                }
                Spacer(minLength:16)
            }
            .foregroundStyle(ink)
        }
    }
    @ViewBuilder private func faceStats(ink:Color)->some View {
        let keys=model.faceKeys
        if keys.isEmpty {
            Text(l.tr("暂无评分","Not rated yet","評価はまだありません")).font(.system(size:14,weight:.semibold)).opacity(0.7)
                .frame(height:84)
        } else {
            let columns=[GridItem(.flexible(),spacing:10),GridItem(.flexible(),spacing:10)]
            LazyVGrid(columns:columns,alignment:.leading,spacing:8) {
                ForEach(keys,id:\.self) {key in
                    HStack(spacing:8) {
                        Text(model.text(key)).font(.system(size:20,weight:.black,design:.rounded)).monospacedDigit()
                            .frame(minWidth:42,alignment:.trailing)
                        Text(CardRole.short(key,l)).font(.system(size:13,weight:.bold)).lineLimit(1).minimumScaleFactor(0.7)
                    }
                }
            }
            .padding(.horizontal,28)
        }
    }
}

private struct CardBack:View {
    @EnvironmentObject private var l:LeagueStore
    let model:PlayerCardModel
    let light:CGPoint
    var body:some View {
        let tier=model.tier,ink=tier.ink
        ZStack {
            StarCardSurface(tier:tier,club:nil,light:CGPoint(x:-light.x,y:light.y),dim:true)
            VStack(spacing:8) {
                HStack {
                    Text(model.name).font(.system(size:17,weight:.black,design:.rounded)).lineLimit(1).minimumScaleFactor(0.6)
                    Spacer()
                    Text(model.code+" · "+(model.rating.map{String($0.overall)} ?? "–"))
                        .font(.system(size:15,weight:.heavy,design:.rounded)).monospacedDigit()
                }
                if model.faceKeys.count>=3 {
                    AbilityRadar(values:model.faceKeys.map{Double(model.value($0) ?? 0)},
                                 labels:model.faceKeys.map{CardRole.short($0,l)},ink:ink,accent:tier.edge)
                        .frame(height:150)
                }
                allAttributes(ink:ink)
                Spacer(minLength:0)
                if model.rating != nil {
                    Text(l.tr("≈ 估算值 · 点按翻回正面","≈ estimate · tap to turn back","≈ 推定値 · タップで表に戻す"))
                        .font(.system(size:10,weight:.semibold)).opacity(0.6)
                }
            }
            .foregroundStyle(ink)
            .padding(22)
        }
    }
    @ViewBuilder private func allAttributes(ink:Color)->some View {
        let keys=CardRole.allKeys.filter{model.value($0) != nil}
        let columns=[GridItem(.flexible(),spacing:14),GridItem(.flexible(),spacing:14)]
        LazyVGrid(columns:columns,alignment:.leading,spacing:6) {
            ForEach(keys,id:\.self){key in
                let v=model.value(key) ?? 0
                VStack(alignment:.leading,spacing:2) {
                    HStack {
                        Text(CardRole.label(key,l)).font(.system(size:11,weight:.semibold)).lineLimit(1).minimumScaleFactor(0.7)
                        Spacer(minLength:2)
                        Text(model.text(key)).font(.system(size:12,weight:.heavy,design:.rounded)).monospacedDigit()
                    }
                    GeometryReader{g in
                        ZStack(alignment:.leading){
                            Capsule().fill(ink.opacity(0.15))
                            Capsule().fill(barColor(v)).frame(width:g.size.width*CGFloat(min(max(v,0),100))/100)
                        }
                    }.frame(height:4)
                }
            }
        }
    }
    private func barColor(_ v:Int)->Color {
        switch v {
        case 85...: return Color(hex:"1FA971")
        case 75..<85: return Color(hex:"8CC63F")
        case 65..<75: return Color(hex:"E6B325")
        default: return Color(hex:"D9772B")
        }
    }
}

/// A hexagon (or n-gon) radar of the card's key attributes. Its shape differs by position.
struct AbilityRadar:View {
    let values:[Double]
    let labels:[String]
    let ink:Color
    let accent:Color
    var body:some View {
        Canvas { ctx,size in
            let n=values.count
            guard n>=3 else {return}
            let center=CGPoint(x:size.width/2,y:size.height/2)
            let radius=min(size.width,size.height)/2-20
            func point(_ i:Int,_ r:Double)->CGPoint {
                let a=Double(i)/Double(n)*2 * .pi - .pi/2
                return CGPoint(x:center.x+CGFloat(cos(a)*r),y:center.y+CGFloat(sin(a)*r))
            }
            for ring in [0.25,0.5,0.75,1.0] {
                var p=Path()
                for i in 0..<n { let q=point(i,Double(radius)*ring); i==0 ? p.move(to:q) : p.addLine(to:q) }
                p.closeSubpath()
                ctx.stroke(p,with:.color(ink.opacity(0.18)),lineWidth:0.8)
            }
            var shape=Path()
            for i in 0..<n {
                // Scale 40...100 onto the radar so differences are visible.
                let v=(min(max(values[i],40),100)-40)/60
                let q=point(i,Double(radius)*v)
                i==0 ? shape.move(to:q) : shape.addLine(to:q)
            }
            shape.closeSubpath()
            ctx.fill(shape,with:.color(accent.opacity(0.45)))
            ctx.stroke(shape,with:.color(ink.opacity(0.85)),lineWidth:1.6)
            for i in 0..<n {
                let q=point(i,Double(radius)+12)
                ctx.draw(Text(labels[i]).font(.system(size:10,weight:.bold)).foregroundColor(ink),at:q)
            }
        }
        .accessibilityHidden(true)
    }
}

// MARK: - Small cards for squad lists

/// Compact rating chip for list rows: overall over the detailed role, coloured by tier.
struct RatingChip:View {
    let rating:PlayerRating?
    let role:String
    var body:some View {
        let tier=CardTier(rating?.overall)
        VStack(spacing:0) {
            Text(rating.map{String($0.overall)} ?? "–").font(.system(size:16,weight:.black,design:.rounded)).monospacedDigit()
            Text(CardRole.code(rating?.group,fallback:role)).font(.system(size:9,weight:.heavy))
        }
        .foregroundStyle(tier.ink)
        .frame(width:40,height:40)
        .background(LinearGradient(colors:tier.base,startPoint:.topLeading,endPoint:.bottomTrailing),
                    in:RoundedRectangle(cornerRadius:9,style:.continuous))
        .overlay(RoundedRectangle(cornerRadius:9,style:.continuous).strokeBorder(tier.edge.opacity(0.8),lineWidth:1))
        .accessibilityHidden(true)
    }
}

/// A flat mini card for the squad card wall.
struct MiniPlayerCard:View {
    @EnvironmentObject private var l:LeagueStore
    let model:PlayerCardModel
    var body:some View {
        let tier=model.tier,ink=tier.ink
        VStack(spacing:3) {
            HStack(alignment:.top) {
                VStack(alignment:.leading,spacing:0) {
                    Text(model.rating.map{String($0.overall)} ?? "–").font(.system(size:24,weight:.black,design:.rounded)).monospacedDigit()
                    Text(model.code).font(.system(size:11,weight:.heavy))
                }
                Spacer(minLength:0)
                VStack(alignment:.trailing,spacing:2) {
                    if let flag=model.flag {Text(flag).font(.system(size:14))}
                    if let number=model.number {Text("#\(number)").font(.system(size:11,weight:.bold)).monospacedDigit().opacity(0.7)}
                }
            }
            Image(systemName:"figure.soccer").font(.system(size:30)).opacity(0.35).frame(height:34)
            Text(model.name).font(.system(size:12,weight:.heavy)).lineLimit(1).minimumScaleFactor(0.6)
            HStack(spacing:6) {
                ForEach(model.faceKeys.prefix(3),id:\.self){key in
                    VStack(spacing:0) {
                        Text(model.value(key).map(String.init) ?? "–").font(.system(size:12,weight:.black,design:.rounded)).monospacedDigit()
                        Text(CardRole.short(key,l)).font(.system(size:8,weight:.bold)).lineLimit(1).minimumScaleFactor(0.6)
                    }.frame(maxWidth:.infinity)
                }
            }
        }
        .foregroundStyle(ink)
        .padding(9)
        .background {
            let shape=RoundedRectangle(cornerRadius:14,style:.continuous)
            ZStack {
                shape.fill(LinearGradient(colors:tier.base,startPoint:.topLeading,endPoint:.bottomTrailing))
                shape.fill(LinearGradient(colors:[.clear,.white.opacity(0.35),.clear],startPoint:.topLeading,endPoint:.bottomTrailing))
                    .blendMode(.softLight)
                shape.strokeBorder(tier.edge.opacity(0.9),lineWidth:1.5)
            }
            .shadow(color:.black.opacity(0.18),radius:5,y:3)
        }
        .accessibilityElement(children:.ignore)
        .accessibilityLabel([model.name,CardRole.name(model.code,l),model.rating.map{l.tr("总评 \($0.overall)","Overall \($0.overall)","総合 \($0.overall)")}].compactMap{$0}.joined(separator:"，"))
    }
}
