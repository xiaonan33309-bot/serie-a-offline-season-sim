import Foundation
import SwiftUI

typealias Payload = [String: Any]

enum GameError: LocalizedError {
    case message(String)
    var errorDescription: String? { if case .message(let message) = self { return message }; return nil }
}
enum Language: String, CaseIterable { case system, zh, en, ja
    static func preference(stored:String?) -> Language {
        stored.flatMap(Language.init(rawValue:)) ?? .system
    }
    func resolve(preferred:[String]) -> Language {
        guard self == .system else { return self }
        let primary=preferred.first?.replacingOccurrences(of:"_",with:"-").split(separator:"-").first?.lowercased()
        switch primary { case "zh":return .zh; case "ja":return .ja; default:return .en }
    }
    var resolved: Language { self == .system ? resolve(preferred:Locale.preferredLanguages) : self }
    func text(_ zh: String, _ en: String, _ ja: String) -> String {
        switch resolved { case .zh: return zh; case .ja: return ja; default: return en }
    }
    func formattingLocale(preferred:[String],current:Locale) -> Locale {
        guard self == .system else { return Locale(identifier:rawValue) }
        let language=resolve(preferred:preferred)
        if current.language.languageCode?.identifier == language.rawValue { return current }
        if let tag=preferred.first,Locale(identifier:tag).language.languageCode?.identifier == language.rawValue {
            return Locale(identifier:tag)
        }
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
protocol Named {
    var en: String { get }
    var zh: String? { get }
    var ja: String? { get }
}
extension Named {
    func name(_ l: Language) -> String {
        let selected=l.text(zh ?? en,en,ja ?? en)
        return selected.allSatisfy(\.isWhitespace) ? en : selected
    }
}
struct Club: Codable, Identifiable, Named {
    let id, en, official, homeKit, awayKit: String
    let zh, ja: String?
    let aliases: [String]
}
struct PlayerCountry: Codable {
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
struct PlayerPosition: Codable, Named, Identifiable {
    let id, en: String
    var zh, ja, slot: String?
    var isGeneral: Bool {["Q201330","Q336286","Q193592","Q280658"].contains(id)}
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

    init(_ player: Player) {
        id=player.id; role=player.role; birthDate=player.birthDate
        recentAppearances=player.recentAppearances
        recentAppearanceFixtures=player.recentAppearanceFixtures
    }
}
enum DataUpdateChannel: String, CaseIterable {
    case cached, openfootball, calendar, roster, wikidata, sportmonks, openData
}

struct Player: Codable, Identifiable, Named {
    let id, club, en, role: String
    var zh, ja, original, qid, source, revision, reason: String?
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
}
struct Fixture: Codable, Identifiable {
    let id, home, away, day: String
    let round: Int
    var status: String
    var kickoff: Double?
    var score: [Int]?
    var providerID, seasonID, homeID, awayID: Int?
    var formVerifiedAt: Double?
    var kickoffSource: String?
}
struct Season: Codable {
    let season: String
    var rosterHash, rosterDate: String
    var clubs: [Club]
    var fixtures: [Fixture]
    var players: [Player]
}
struct Standing: Codable, Identifiable {
    let club: String
    let rank: Int
    let gp,w,d,l,gf,ga,gd,pts: Int?
    let form: String
    var id: String { club }
}
struct Draft: Codable {
    var shape = "4-3-3"
    var ids: [String?] = []
    var bench: [String]?
}
struct ReportPlayer: Codable, Identifiable, Named {
    let id, en, club, role: String
    let zh, ja: String?
    let number: Int?
    let stats: [String: Double]
    var started,appeared: Bool?
    var entered,exited: Int?
    var fitnessAtEntry,fitnessAtExit: Int?
    var fitnessHistory: Bool?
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
    var ids: [String?]
    let bench: [String]
    var subs,windows: Int
    var pending: Bool
    var players: [ActivePlayer]
    var injuryVacancies:[String:Int]?
}
struct MatchEvent: Codable, Identifiable {
    let id,side,time,half,minute,added: Int
    let kind: String
    let a,b: String?
    var reason: String?
    var minimum: Int?
    var move: String?
    var shotBody,shotOrigin: String?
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
    var added: Int?
    var score: [Int]
    let confirmed: Bool
    var motion: Movement
    var events: [MatchEvent]
    var teams: [ActiveTeam]
}
struct DisplayFrame: Decodable {
    struct TeamUpdate: Decodable {
        let shape: String
        let ids: [String?]
        let subs, windows: Int
        let pending: Bool
        let played, yellow: [Int]
        let appeared: [Bool]
        let fitness: [Int]?
        let injury:[String?]?
        let red:[Int]?
        let injuryVacancies:[String:Int]?

        func apply(to team: inout ActiveTeam) throws {
            let count=team.players.count
            guard played.count==count, yellow.count==count, appeared.count==count,
                  fitness == nil || fitness?.count == count,red == nil || red?.count == count,
                  injury == nil || injury?.count == count else {throw GameError.message("lineup")}
            team.shape=shape; team.ids=ids; team.subs=subs; team.windows=windows; team.pending=pending
            team.injuryVacancies=injuryVacancies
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
        let teams: [TeamUpdate]?
    }
    let revision: String
    let elapsed: Double
    let clock,interval: Int
    let game: LiveGame?
    let update: Update?

    func applying(to previous:LiveGame?, fixture:String) throws -> LiveGame {
        guard var state=game ?? previous, state.fixture==fixture else{throw GameError.message("missing")}
        state.elapsed=elapsed; state.clock=clock; state.interval=interval
        if let update {
            state.half=update.half; state.phase=update.phase; state.added=update.added; state.score=update.score
            if let motion=update.motion {state.motion=motion}
            if !update.events.isEmpty {state.events=Array((update.events+state.events).prefix(35))}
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
let shapes = ["4-3-3", "4-4-2", "3-5-2", "4-2-3-1", "3-4-3", "5-3-2"]

