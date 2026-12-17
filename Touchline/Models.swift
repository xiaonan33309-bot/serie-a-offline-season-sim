import Foundation
import SwiftUI

typealias Payload = [String: Any]

enum GameError: LocalizedError {
    case message(String)
    var errorDescription: String? { if case .message(let message) = self { return message }; return nil }
}
enum Language: String, CaseIterable {
    case system, zh = "zh-Hans", zhHant = "zh-Hant", en, ja

    static func preference(stored:String?) -> Language {
        if stored == "zh" { return .zh } // Build 2's explicit Chinese preference.
        return stored.flatMap(Language.init(rawValue:)) ?? .system
    }
    private static func supported(_ identifier:String) -> Language? {
        let tags=identifier.replacingOccurrences(of:"_",with:"-").lowercased().split(separator:"-")
        switch tags.first {
        case "zh":
            if tags.contains("hans") { return .zh }
            if tags.contains("hant") { return .zhHant }
            return tags.contains(where:{["tw","hk","mo"].contains($0)}) ? .zhHant : .zh
        case "ja": return .ja
        case "en": return .en
        default: return nil
        }
    }
    func resolve(preferred:[String]) -> Language {
        guard self == .system else { return self }
        return preferred.lazy.compactMap(Self.supported).first ?? .en
    }
    var resolved: Language { self == .system ? resolve(preferred:Locale.preferredLanguages) : self }
    func text(_ zh: String, _ en: String, _ ja: String) -> String {
        switch resolved {
        case .zh: return zh
        case .zhHant: return ChineseScript.traditional.convert(zh)
        case .ja: return ja
        default: return en
        }
    }
    func formattingLocale(preferred:[String],current:Locale) -> Locale {
        guard self == .system else { return Locale(identifier:rawValue) }
        let language=resolve(preferred:preferred)
        if Self.supported(current.identifier) == language { return current }
        if let tag=preferred.first(where:{Self.supported($0)==language}) { return Locale(identifier:tag) }
        return Locale(identifier:language.rawValue)
    }
    var locale: Locale {
        self == .system ? formattingLocale(preferred:Locale.preferredLanguages,current:.autoupdatingCurrent)
                        : Locale(identifier:rawValue)
    }
    func kickoffLabel(_ timestamp:Double) -> String {
        Date(timeIntervalSince1970:timestamp).formatted(Date.FormatStyle(date:.abbreviated,time:.shortened).locale(locale))
    }
}
// Apple's ICU transliterators also cover legacy records and newly downloaded generic zh labels.
// Cache repeated list rows and commentary phrases, with a bound for numbers and interpolated names.
private enum ChineseScript {
    case simplified, traditional
    private static let hans=NSCache<NSString,NSString>()
    private static let hant=NSCache<NSString,NSString>()
    private static let configure:Void = { hans.countLimit=2048; hant.countLimit=2048 }()

    func convert(_ input:String)->String {
        guard !input.isEmpty else { return input }
        _ = Self.configure
        let cache=self == .traditional ? Self.hant : Self.hans
        if let hit=cache.object(forKey:input as NSString) { return hit as String }
        let transform=StringTransform(rawValue:self == .traditional ? "Simplified-Traditional":"Traditional-Simplified")
        let value=input.applyingTransform(transform,reverse:false) ?? input
        cache.setObject(value as NSString,forKey:input as NSString)
        return value
    }
}
protocol Named {
    var id: String { get }
    var en: String { get }
    var zh: String? { get }
    var zhHant: String? { get }
    var ja: String? { get }
}
extension Named {
    var zhHant: String? { nil }
    func name(_ l: Language) -> String {
        func usable(_ value:String?)->String? {
            value.flatMap { $0.allSatisfy(\.isWhitespace) ? nil : $0 }
        }
        switch l.resolved {
        case .zh:
            if let verified = MainlandPlayerNames.byID[id] { return verified }
            return (usable(zh) ?? usable(zhHant)).map(ChineseScript.simplified.convert) ?? en
        case .zhHant:
            if let regional=usable(zhHant) { return regional }
            // Existing installations can open an old report or match draft without refreshing the roster.
            if id.hasPrefix("Q"),let regional=BundledTraditionalNames.byID[id] { return regional }
            return usable(zh).map(ChineseScript.traditional.convert) ?? en
        case .ja: return usable(ja) ?? en
        default: return en
        }
    }
    func matchesName(_ query:String)->Bool {
        if query.isEmpty { return true }
        if [en,zh,zhHant,ja].compactMap({$0}).contains(where:{$0.localizedCaseInsensitiveContains(query)}) { return true }
        guard query.unicodeScalars.contains(where:{(0x3400...0x9FFF).contains($0.value)}) else { return false }
        return name(.zh).localizedCaseInsensitiveContains(ChineseScript.simplified.convert(query))
            || name(.zhHant).localizedCaseInsensitiveContains(ChineseScript.traditional.convert(query))
    }
}
// A script conversion cannot turn a regional transliteration into a mainland football name.
// Resolve by Wikidata person ID at display time so cached rosters, commentary and old reports
// all use the same verified name, even offline or after a refresh returns a generic zh label.
private enum MainlandPlayerNames {
    // AC Milan's Chinese and English 2026/27 first-team profiles, checked 2026-12-02.
    // https://www.acmilan.com/cn/teams/men-first-team
    // https://www.acmilan.com/en/teams/men-first-team
    static let byID: [String: String] = [
        "Q4201935": "彼得罗·泰拉恰诺",
        "Q20994068": "佩尔维斯·埃斯图皮尼安",
        "Q108200391": "科尼·德温特",
        "Q18616995": "鲁本·洛夫图斯-奇克",
        "Q60621615": "贡萨洛·拉莫斯",
        "Q22279773": "克里斯蒂安·普利西奇",
        "Q18962": "阿德里安·拉比奥",
        "Q139829416": "桑孔·迪亚瓦拉",
        "Q483837": "卢卡·莫德里奇",
        "Q17274709": "麦克·迈尼昂",
        "Q57017297": "塞缪尔·丘库埃泽",
        "Q110616805": "迭戈·莫雷拉",
        "Q24068577": "菲卡约·托莫里",
        "Q135528882": "克里斯蒂安·科莫托",
        "Q98816361": "阿尔东·亚沙里",
        "Q61899299": "斯特拉希尼亚·帕夫洛维奇",
        "Q122789756": "大卫·巴特萨吉",
        "Q109255453": "马里奥·希拉",
        "Q137179503": "瓦列里·伊万诺夫·弗拉基米罗夫",
        "Q110137666": "菲利波·泰拉恰诺",
        "Q37893002": "马特奥·加比亚",
        "Q49166190": "阿莱克斯·萨勒马科尔斯",
        "Q124880786": "阿尔法乔·西塞",
        "Q117263625": "弗朗切斯科·卡玛尔达",
        "Q99304192": "尤纳斯·穆萨",
        "Q130316144": "洛伦佐·托里亚尼"
    ]
}
private enum BundledTraditionalNames {
    private struct Row:Decodable { let id:String; let zhHant:String? }
    private struct Roster:Decodable { let players:[Row] }
    static let byID:[String:String] = {
        guard let raw=try? Runtime.resource("season","json"),
              let roster=try? JSONDecoder().decode(Roster.self,from:Data(raw.utf8)) else { return [:] }
        var labels=[String:String]()
        for row in roster.players { if let name=row.zhHant { labels[row.id]=name } }
        return labels
    }()
}
struct Club: Codable, Identifiable, Named {
    let id, en, official, homeKit, awayKit: String
    let zh, ja: String?
    let aliases: [String]
}
struct PlayerCountry: Codable, Equatable {
    let iso2: String?
    let name: String
    var qid, zh, ja: String?

    func display(_ language: Language) -> String {
        let translated = language.text(zh ?? "", name, ja ?? "")
        if !translated.isEmpty { return translated }
        if let iso2,let local=language.locale.localizedString(forRegionCode:iso2) {
            // A provider may pair a football nation with its sovereign state's ISO code.
            let canonical=Locale(identifier:"en").localizedString(forRegionCode:iso2)
            if name==iso2 || canonical?.caseInsensitiveCompare(name) == .orderedSame {return local}
        }
        return name
    }
}
struct CountryEvidence: Codable {
    var citizenships: [PlayerCountry] = []
    var sportCountries: [PlayerCountry] = []
}
struct PlayerBiographies: Decodable {
    struct Entry: Decodable {
        let heightCm: Int?
        let foot, footSource, birthplace: String?
        let citizenships, sportCountries: [String]?
    }
    let byPlayer: [String:Entry]
    let labels: [String:PlayerCountry]

    static let bundled: PlayerBiographies? = {
        guard let url=Bundle.main.url(forResource:"player-biographies",withExtension:"json"),
              let data=try? Data(contentsOf:url) else {return nil}
        return try? JSONDecoder().decode(PlayerBiographies.self,from:data)
    }()
}
struct PlayerPosition: Codable, Named, Identifiable {
    let id, en: String
    var zh, ja, slot: String?
    var isGeneral: Bool {["Q201330","Q336286","Q193592","Q280658"].contains(id)}
}
extension PlayerPosition {
    /// A lineup slot code (CB, LB, DM, LW, ST, ...) as a named position.
    static func slot(_ code:String)->PlayerPosition? {
        let names:[String:(String,String,String)]=[
            "GK":("Goalkeeper","门将","ゴールキーパー"),"CB":("Centre-back","中后卫","センターバック"),
            "LB":("Left-back","左后卫","左サイドバック"),"RB":("Right-back","右后卫","右サイドバック"),
            "LWB":("Left wing-back","左翼卫","左ウイングバック"),"RWB":("Right wing-back","右翼卫","右ウイングバック"),
            "FB":("Full-back","边后卫","サイドバック"),"DM":("Defensive midfielder","防守型中场","守備的ミッドフィールダー"),
            "CM":("Central midfielder","中前卫","セントラルミッドフィールダー"),"LM":("Left midfielder","左前卫","左サイドハーフ"),
            "RM":("Right midfielder","右前卫","右サイドハーフ"),"WM":("Wide midfielder","边前卫","サイドハーフ"),
            "AM":("Attacking midfielder","前腰","攻撃的ミッドフィールダー"),"LW":("Left winger","左边锋","左ウイング"),
            "RW":("Right winger","右边锋","右ウイング"),"W":("Winger","边锋","ウイング"),
            "ST":("Striker","中锋","ストライカー"),"CF":("Centre-forward","中锋","センターフォワード")]
        guard let n=names[code] else {return nil}
        // The engine's formation board names a striker CF and has no wing-back slot.
        let board=["ST":"CF","LWB":"LB","RWB":"RB"][code] ?? code
        return PlayerPosition(id:"slot:"+code,en:n.0,zh:n.1,ja:n.2,slot:board)
    }
}
struct PositionCatalog: Decodable {
    let catalog: [String:PlayerPosition]
    let byPlayer: [String:[String]]
    static let bundled: PositionCatalog? = {
        guard let text=try? Runtime.resource("player-positions","json") else{return nil}
        return try? JSONDecoder().decode(PositionCatalog.self,from:Data(text.utf8))
    }()
    func evidence(_ ids:[String])->[PlayerPosition] {
        Set(ids).compactMap{catalog[$0]}.sorted{a,b in
            if a.isGeneral != b.isGeneral {return !a.isGeneral}
            if (a.slot == nil) != (b.slot == nil) {return a.slot != nil}
            return a.id<b.id
        }
    }
}
struct PlayerProfile: Codable {
    struct Attributes: Codable { let passing, finishing, ballWinning, goalkeeping: Double? }
    var estimatedFrom: String?
    struct Dynamic: Codable { let form, workload: Double? }
    struct Style: Codable { let shooting, discipline: Double? }
    struct Personality: Codable { let shotSelection, challenges: String? }
    struct Trait: Codable, Identifiable {
        let kind, direction: String
        let rate, baseline: Double
        let minutes: Int
        var referenceSource: String?
        var id: String { kind }

        func referenceLabel(_ language:Language,position:String)->String {
            switch referenceSource {
            case "league": return language.text("本季\(position)参考","\(position) reference this season","今季の\(position)基準")
            case "historical": return language.text("2017/18 \(position)参考","2017/18 \(position) reference","2017/18の\(position)基準")
            default: return language.text("\(position)参考","\(position) reference","\(position)基準")
            }
        }

        func title(_ language: Language) -> String? {
            PlayingTendency(kind:kind,direction:direction).title(language)
        }
    }
    struct PlayingTendency: Codable {
        let kind,direction: String
        func title(_ language: Language) -> String? {
            let action: String
            switch kind {
            case "shotVolume": action=language.text("射门","Shot attempts","シュート")
            case "passInvolvement": action=language.text("成功传球","Completed passes","パス成功本数")
            case "dribbleFrequency": action=language.text("过人尝试","Take-on attempts","ドリブル突破の試行")
            case "longDistribution": action=language.text("长传尝试","Long passes attempted","ロングパスの試行")
            case "crossing": action=language.text("传中尝试","Crosses attempted","クロスの試行")
            case "chanceCreation": action=language.text("关键传球","Key passes","キーパス")
            case "interceptionFrequency": action=language.text("传球拦截","Pass interceptions","パスカット")
            default: return nil
            }
            switch direction {
            case "high": return language.text(action+"较多","More "+action.lowercased(),action+"が多い")
            case "low": return language.text(action+"较少","Fewer "+action.lowercased(),action+"が少ない")
            case "typical": return action
            default: return nil
            }
        }
    }
    let attributes: Attributes
    let dynamic: Dynamic
    let style: Style
    var personality: Personality?
    var traits: [Trait]?

    func standout(_ language: Language) -> String? {
        // The model orders these by the strength of the observed difference after shrinkage.
        traits?.lazy.filter{$0.direction=="high" || $0.direction=="low"}.compactMap{$0.title(language)}.first
    }
}
struct RecordedAppearance: Codable, Equatable {
    let kickoff, minutes: Double
    var fixtureID, club: String?
}
struct FitnessProfile: Decodable {
    let ageYears: Int?
    let minutes7d, hoursSinceKickoff, estimatedReadiness: Double?
    let observedGames: Int?
}
struct LineupReadiness: Decodable {
    let score, observedGames: Int
    let expectedGames: Int?

    func label(_ language:Language)->String {
        let fitness=language.text("体能","Fitness","体力")+" \(score)"
        guard let expectedGames,observedGames<expectedGames else{return fitness}
        return fitness+" · "+language.text("已知 \(observedGames)/\(expectedGames) 场",
                                           "\(observedGames)/\(expectedGames) matches recorded",
                                           "\(expectedGames)試合中\(observedGames)試合を記録")
    }
}
struct LineupFitnessInput: Encodable, Equatable {
    let id, role: String
    let birthDate: String?
    let recentAppearances: [RecordedAppearance]?
    let recentAppearanceFixtures: Int?
    let simulatedAppearances: [RecordedAppearance]?

    init(_ player: Player) {
        id=player.id; role=player.role; birthDate=player.birthDate
        recentAppearances=player.recentAppearances
        recentAppearanceFixtures=player.recentAppearanceFixtures
        simulatedAppearances=player.simulatedAppearances
    }
}
enum DataUpdateChannel: String, CaseIterable {
    case cached, openfootball, calendar, roster, wikidata, sportmonks, openData
}

struct Player: Codable, Identifiable, Named {
    let id, club, en: String
    /// GK, DF, MF or FW; "UNK" until a source names it (see LeagueStore.mergeBiographies).
    var role: String
    /// "wikipedia" for a player the open squad file misses and the club season page lists.
    var listedBy: String?
    var zh, ja, original, qid, source, revision, reason: String?
    var zhHant: String?
    var availability: String
    var number, providerID: Int?
    var stats: [String: Double]
    var traitReference: [String: Double]?
    var recent: [String: Double]?
    var statsCovered: Bool?
    var availabilityUpdatedAt: Double?
    var countries: CountryEvidence?
    var positionEvidence: [PlayerPosition]?
    var providerPosition: PlayerPosition?
    var providerNationality: PlayerCountry?
    var profile: PlayerProfile?
    var birthDate, providerBirthDate, wikidataBirthDate: String?
    var recentAppearances: [RecordedAppearance]?
    var recentAppearanceFixtures: Int?
    var recentAppearanceScope: String?
    var publicStats: PublicPlayerStats?
    var ratings: PlayerRating?
    /// Carried over from earlier fixtures of the simulated season (Engine.seasonConsequences):
    /// "injured" or "suspended", with the return time or the matches still to serve.
    var seasonAbsence: String?
    var absentUntil: Double?
    var bannedMatches: Int?
    var seasonYellows: Int?
    var simulatedAppearances: [RecordedAppearance]?
}
/// Touchline's own rating of a player (Tools/player-ratings.mjs): an overall score out
/// of 100 and detailed attributes, rebuilt from public sources and downloaded with the
/// match model. `measured` lists the attributes the sources measure; the others are estimates.
struct PlayerRating: Codable, Equatable {
    var overall: Int
    var group: String
    var attrs: [String: Int]
    var personality: [String: Int]?
    /// Hidden attributes (consistency, big matches, versatility, ...); `hiddenMeasured`
    /// lists those that rest on evidence rather than estimate.
    var hidden: [String: Int]?
    var hiddenMeasured: [String]?
    var specialties: [String]?
    var captain: Bool?
    var captainEstimated: Bool?
    var measured: [String]?
    var confidence: Double?
    var engine: [String: Double]
    var version: Int?
    /// Plain facts gathered with the ratings for every registered player, so the
    /// player page is complete where Wikidata has gaps (Tools/build-player-ratings.mjs).
    var profile: RatingProfile?
}
struct RatingProfile: Codable, Equatable {
    var positions: [String]?
    var foot: String?
    /// Use of the weaker foot, 1–5.
    var weakFoot: Int?
    var heightCm: Int?
    var birthDate: String?
    var country: PlayerCountry?
    var number: Int?
    var contractEnd: String?
    /// This season's statistics as percentiles among players of the same line, 0–100, higher is better.
    var percentiles: [String: Int]?
}
/// Real injuries and suspensions (Models/availability.json, Tools/build-availability.mjs).
struct AvailabilityFile: Codable {
    struct Entry: Codable { let status: String; let until: String?; let sources: [String]? }
    let format: Int
    let version: Int
    let generatedAt: String
    let players: [String: Entry]
}
struct PlayerRatingsFile: Codable {
    let format: Int
    let version: Int
    let players: [String: PlayerRating]
}
/// Season totals from public Wikipedia season articles, refreshed on the device.
struct PublicPlayerStats: Codable, Equatable {
    var source: String
    var season: Int?
    var minutes: Double
    var minutesEstimated: Bool?
    var games, starts, goals, assists, conceded, yellow, red: Double?
    var involvement: Double?
}
struct Fixture: Codable, Identifiable {
    let id, home, away: String
    var day: String
    let round: Int
    var status: String
    var kickoff: Double?
    var score: [Int]?
    var providerID, seasonID, homeID, awayID: Int?
    var formVerifiedAt: Double?
    var kickoffSource: String?
}
struct PublicBookingEvent: Codable {
    let club, name, type: String
    let playerID: String?
    let minute, added: Int
}

struct PublicBookingReport: Codable {
    let score: [Int]
    let article, updated: String
    let revision: Int
    let events: [PublicBookingEvent]
}

struct Season: Codable {
    var publicBookings: [String:PublicBookingReport]?
    let season: String
    var rosterHash, rosterDate: String
    var clubs: [Club]
    var fixtures: [Fixture]
    var players: [Player]
    var leaderboards: [String:PublicLeaderboard]?
    var publicReports: [String:PublicMatchReport]?
    var publicStatsUpdated: Date?
}
struct PublicMatchReport: Codable {
    let score: [Int]
    let events: [PublicGoal]
    let revision: Int
    let article: String
    let officialURL: URL?
    var sourceURL: URL? { URL(string:"https://it.wikipedia.org/w/index.php?oldid=\(revision)") }
}
struct PublicGoal: Codable, Identifiable {
    let club,player,kind: String
    let playerID: String?
    let minute: Int
    let added: Int?
    var id: String { "\(club)|\(player)|\(minute)|\(added ?? 0)|\(kind)" }
}
// Pre-match forecast from the dynamic attack/defence ratings (ratings.js).
struct MatchForecast: Codable, Equatable {
    struct Likely: Codable, Equatable {let score:[Int];let p:Double}
    let goals:[Double]
    let probs:[Double]
    var likely:[Likely]?
    var asOf:String?
}
struct ClubRating: Codable, Identifiable, Equatable {
    let club:String
    let attack,defence,goalsFor,goalsAgainst,rating:Double
    let games:Int
    var id:String{club}
}
struct SeasonOutlook: Codable, Equatable {
    let through:String?
    let forecasts:[String:MatchForecast]
    let table:[ClubRating]
}
struct Standing: Codable, Identifiable {
    let club: String
    let rank: Int
    let gp,w,d,l,gf,ga,gd,pts: Int?
    let form: String
    var id: String { club }
}
/// A player in a saved lineup who cannot play the next fixture.
struct LineupIssue: Identifiable, Equatable {
    enum Reason: String { case injured, suspended, left, unregistered, number }
    let id: String
    let player: Player?
    let reason: Reason
    let starter: Bool
    static func == (a: LineupIssue, b: LineupIssue) -> Bool { a.id == b.id && a.reason == b.reason && a.starter == b.starter }
}
struct Draft: Codable {
    var shape = "4-3-3"
    var ids: [String?] = []
    /// Slots dragged by hand on the tactics board: eleven [x, y] points in metres
    /// (x from the side's own goal line, y from its left touchline). nil is the plain shape.
    var layout: [[Double]]?
    var bench: [String]?
    /// Team instructions chosen before kickoff; the engine starts the match with them.
    var instructions: TeamInstructions?
}
struct ReportPlayer: Codable, Identifiable, Named {
    let id, en, club, role: String
    let zh, ja: String?
    var zhHant: String?
    let number: Int?
    let stats: [String: Double]
    var started,appeared: Bool?
    var entered,exited: Int?
    var fitnessAtEntry,fitnessAtExit: Int?
    var fitnessHistory: Bool?
    var injury: String?
}
struct PastTeamReport: Codable {
    let fixtureID, status: String
    let providerID: Int?
    let kickoff: Double
    let rows: [ReportPlayer]
}
struct SavedMatch: Identifiable {
    let id: String
    let start: Double
    let score: [Int]
}
struct MatchDraft: Identifiable {
    let id: String
    let kickoff, savedAt: Double
    let pausedAt: Double?
    let start:Double
}
struct Point2: Codable { let x,y: Double }
struct Marker: Codable, Identifiable {
    let id: String
    let x,y: Double
    let side,number: Int
    let keeper: Bool
}
struct Movement: Codable {
    let begin,end,travel,delay: Double
    let from,to: [Marker]
    let ballFrom,ballTo: Point2
    let sourceID,receiverID: String?
}
struct ActivePlayer: Codable, Identifiable, Named {
    let id,en,role,availability: String
    let zh,ja: String?
    var zhHant: String?
    let number: Int?
    var appeared: Bool
    var yellow,played: Int?
    var red:Int?
    var injury:String?
    var fitness: Int?
    var fitnessHistory: Bool?
    var playingTendency: PlayerProfile.PlayingTendency?
    var positions: [PlayerPosition]?
}
extension ActivePlayer {
    func commentaryName(_ language:Language) -> String {
        let playerName=name(language)
        guard let number else {return playerName}
        return language.text("\(number) 号 \(playerName)","#\(number) \(playerName)","\(number)番 \(playerName)")
    }
}
struct ActiveTeam: Codable {
    let club,kit: String
    var shape: String
    var layout: [[Double]]?
    var ids: [String?]
    let bench: [String]
    var subs,windows: Int
    var pending: Bool
    var players: [ActivePlayer]
    var injuryVacancies:[String:Int]?
    var instructions: TeamInstructions?
}
/// FM-style team instructions. Each lever is -1, 0 or 1. Route: -1 patient build-up
/// and through balls, +1 direct long balls on the counter. Delivery: -1 low crosses
/// and cut-backs, +1 high crosses.
struct TeamInstructions: Codable, Equatable {
    var mentality = 0
    var pressing = 0
    var tempo = 0
    var width = 0
    var route = 0
    var delivery = 0
    static let keys = ["mentality","pressing","tempo","width","route","delivery"]
    init() {}
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        mentality = try c.decodeIfPresent(Int.self, forKey: .mentality) ?? 0
        pressing = try c.decodeIfPresent(Int.self, forKey: .pressing) ?? 0
        tempo = try c.decodeIfPresent(Int.self, forKey: .tempo) ?? 0
        width = try c.decodeIfPresent(Int.self, forKey: .width) ?? 0
        route = try c.decodeIfPresent(Int.self, forKey: .route) ?? 0
        delivery = try c.decodeIfPresent(Int.self, forKey: .delivery) ?? 0
    }
    subscript(key: String) -> Int {
        get { switch key { case "mentality": mentality; case "pressing": pressing; case "tempo": tempo; case "route": route; case "delivery": delivery; default: width } }
        set { switch key { case "mentality": mentality=newValue; case "pressing": pressing=newValue; case "tempo": tempo=newValue; case "route": route=newValue; case "delivery": delivery=newValue; default: width=newValue } }
    }
    var payload: [String: Int] { ["mentality":mentality,"pressing":pressing,"tempo":tempo,"width":width,"route":route,"delivery":delivery] }
}
struct MatchEvent: Codable, Identifiable {
    let id,side,time,half,minute,added: Int
    let kind: String
    let a,b: String?
    var reason: String?
    var minimum: Int?
    var move: String?
    var shotBody,shotOrigin: String?
    var passType,shotType: String?
    var stamp: String { added > 0 ? "\(minute)+\(added)′" : "\(minute)′" }
}
struct LiveGame: Codable {
    var dataMode: String?
    var dataChannel: String?
    var verifiedAt: Double?
    var rosterAsOf: String?
    var availabilityAsOf: Double?
    var usedCachedData: Bool?
    var rulesVersion: Int?
    let fixture: String
    var phase: String
    let start: Double
    var elapsed: Double
    var half: Int
    let controlled: Int
    var clock,interval: Int
    /// Match seconds per real second; nil for matches started before speed control.
    var speed: Double?
    var added: Int?
    var score: [Int]
    let confirmed: Bool
    var motion: Movement
    var events: [MatchEvent]
    /// Every goal and card so far, oldest first (nil from older engines).
    var keyEvents: [MatchEvent]?
    var teams: [ActiveTeam]
}
struct DisplayFrame: Decodable {
    struct TeamUpdate: Decodable {
        let shape: String
        let layout: [[Double]]?
        let ids: [String?]
        let subs, windows: Int
        let pending: Bool
        let played, yellow: [Int]
        let appeared: [Bool]
        let fitness: [Int]?
        let injury:[String?]?
        let red:[Int]?
        let injuryVacancies:[String:Int]?
        let instructions: TeamInstructions?

        func apply(to team: inout ActiveTeam) throws {
            let count=team.players.count
            guard played.count==count, yellow.count==count, appeared.count==count,
                  fitness == nil || fitness?.count == count,red == nil || red?.count == count,
                  injury == nil || injury?.count == count else {throw GameError.message("lineup")}
            team.shape=shape; team.layout=layout; team.ids=ids; team.subs=subs; team.windows=windows; team.pending=pending
            team.injuryVacancies=injuryVacancies
            team.instructions=instructions
            for i in team.players.indices {
                team.players[i].played=played[i]; team.players[i].yellow=yellow[i]; team.players[i].appeared=appeared[i]
                if let fitness {team.players[i].fitness=fitness[i]}
                if let injury {team.players[i].injury=injury[i]}
                if let red {team.players[i].red=red[i]}
            }
        }
    }
    struct Update: Decodable {
        let half: Int
        let phase: String
        let added: Int?
        let score: [Int]
        let motion: Movement?
        let events: [MatchEvent]
        let keyEvents: [MatchEvent]?
        let teams: [TeamUpdate]?
    }
    let revision: String
    let elapsed: Double
    let clock,interval: Int
    let speed: Double?
    let game: LiveGame?
    let update: Update?

    func applying(to previous:LiveGame?, fixture:String) throws -> LiveGame {
        guard var state=game ?? previous, state.fixture==fixture else{throw GameError.message("missing")}
        state.elapsed=elapsed; state.clock=clock; state.interval=interval
        if let speed {state.speed=speed}
        if let update {
            state.half=update.half; state.phase=update.phase; state.added=update.added; state.score=update.score
            if let motion=update.motion {state.motion=motion}
            if !update.events.isEmpty {state.events=Array((update.events+state.events).prefix(35))}
            if let keyEvents=update.keyEvents {state.keyEvents=keyEvents}
            if let teams=update.teams {
                guard teams.count==state.teams.count else{throw GameError.message("lineup")}
                for i in teams.indices {try teams[i].apply(to:&state.teams[i])}
            }
        }
        return state
    }
}
extension Encodable {
    func object() throws -> Any {
        try JSONSerialization.jsonObject(with: JSONEncoder().encode(self), options: .fragmentsAllowed)
    }
}
extension Color {
    init(hex: String) {
        let n = UInt32(hex.trimmingCharacters(in: CharacterSet(charactersIn: "#")), radix: 16) ?? 0x44554A
        self.init(red: Double(n >> 16 & 255)/255, green: Double(n >> 8 & 255)/255, blue: Double(n & 255)/255)
    }
}
/// Every formation the engine knows, grouped by the number of defenders.
struct ShapeGroup: Identifiable {
    let backs: Int
    let shapes: [String]
    var id: Int { backs }
}
let shapeGroups: [ShapeGroup] = [
    ShapeGroup(backs: 4, shapes: ["4-3-3", "4-4-2", "4-2-3-1", "4-1-4-1", "4-4-1-1", "4-3-2-1", "4-3-1-2", "4-1-2-1-2", "4-2-2-2", "4-1-3-2", "4-5-1", "4-2-4"]),
    ShapeGroup(backs: 3, shapes: ["3-5-2", "3-4-3", "3-4-2-1", "3-4-1-2", "3-1-4-2"]),
    ShapeGroup(backs: 5, shapes: ["5-3-2", "5-4-1", "5-2-3", "5-2-1-2"])
]
let shapes = shapeGroups.flatMap(\.shapes)
/// A slot of the tactics board: its line (GK, DF, MF, FW) and spot in metres.
struct BoardSlot: Decodable, Equatable {
    let role: String
    let x, y: Double
    var point: [Double] { [x, y] }
}


/// The name on a pitch marker: the surname, as on a shirt. English names keep the last
/// word; translated names keep the part after the middle dot (劳塔罗·马丁内斯 → 马丁内斯),
/// so a long name fits under the marker instead of being cut off.
func pitchName(_ full:String,language:Language)->String {
    let separators:Set<Character>=["·","・","•","‧"]
    if full.contains(where:{separators.contains($0)}),
       let last=full.split(whereSeparator:{separators.contains($0)}).last.map({$0.trimmingCharacters(in:.whitespaces)}),!last.isEmpty {
        return last
    }
    if language.resolved == .en, let last=full.split(separator:" ").last {return String(last)}
    return full
}
