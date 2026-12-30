import Foundation
import SwiftUI

typealias Payload = [String: Any]

enum GameError: LocalizedError {
    case message(String)
    var errorDescription: String? { if case .message(let message) = self { return message }; return nil }
}
enum Language: String, CaseIterable {
    case system, zh = "zh-Hans", zhHant = "zh-Hant", en, ja, fr, de, es, it, pt, ko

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
        case "fr": return .fr
        case "de": return .de
        case "es": return .es
        case "it": return .it
        case "pt": return .pt
        case "ko": return .ko
        default: return nil
        }
    }
    /// Interface text in these languages comes from ui-translations.json, keyed by the English text.
    /// Player and club names stay in their English (Latin-script) form.
    var usesCatalog: Bool { [.fr,.de,.es,.it,.pt,.ko].contains(resolved) }
    /// The picker's label for a language, in that language.
    var nativeName: String {
        switch self {
        case .system, .en: return "English"
        case .zh: return "简体中文"
        case .zhHant: return "繁體中文"
        case .ja: return "日本語"
        case .fr: return "Français"
        case .de: return "Deutsch"
        case .es: return "Español"
        case .it: return "Italiano"
        case .pt: return "Português"
        case .ko: return "한국어"
        }
    }
    /// League place as an ordinal ("3e", "3.", "3.º", "3º", "3위") for the catalog languages.
    func ordinal(_ n:Int) -> String? {
        switch resolved {
        case .fr: return n == 1 ? "1er" : "\(n)e"
        case .de: return "\(n)."
        case .es: return "\(n).º"
        case .it, .pt: return "\(n)º"
        case .ko: return "\(n)위"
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
        case .fr, .de, .es, .it, .pt, .ko: return UICatalog.translate(en,resolved)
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
/// Interface text for French, German, Spanish, Italian, Portuguese and Korean.
/// Tools/ui-strings.mjs collects the English argument of every language.text/l.tr call and
/// Tools/ui-translations.tsv holds its translations; the build step writes ui-translations.json.
/// Keys with "{0}", "{1}" … stand for Swift interpolations, so "Matchday \(n)" arrives here as
/// "Matchday 7" and is matched against the template "Matchday {0}". Unknown text stays English.
enum UICatalog {
    private struct Template {
        let regex: NSRegularExpression
        let anchor: String
        let values: [String]
    }
    private struct Table {
        var languages: [Language] = []
        var exact: [String:[String]] = [:]
        var templates: [Template] = []
    }
    private static let table: Table = {
        guard let url=Bundle.main.url(forResource:"ui-translations",withExtension:"json"),
              let data=try? Data(contentsOf:url),
              let root=try? JSONSerialization.jsonObject(with:data) as? [String:Any],
              let codes=root["languages"] as? [String],
              let strings=root["strings"] as? [String:[String]] else { return Table() }
        var table=Table()
        table.languages=codes.compactMap(Language.init(rawValue:))
        let placeholder=try? NSRegularExpression(pattern:"\\{(\\d+)\\}")
        var templates:[(length:Int,key:String,template:Template)]=[]
        for (key,values) in strings {
            let unescaped={(text:String) in text.replacingOccurrences(of:"{{",with:"{").replacingOccurrences(of:"}}",with:"}")}
            let range=NSRange(key.startIndex..., in:key)
            guard let placeholder,placeholder.firstMatch(in:key,range:range) != nil else {
                table.exact[unescaped(key)]=values; continue
            }
            // Literal pieces between placeholders; the longest one is a cheap pre-filter.
            var pattern="^", literals:[String]=[], last=key.startIndex
            for match in placeholder.matches(in:key,range:range) {
                guard let whole=Range(match.range,in:key) else { continue }
                let literal=unescaped(String(key[last..<whole.lowerBound]))
                literals.append(literal)
                pattern+=NSRegularExpression.escapedPattern(for:literal)+"(.*?)"
                last=whole.upperBound
            }
            let tail=unescaped(String(key[last...]))
            literals.append(tail)
            pattern+=NSRegularExpression.escapedPattern(for:tail)+"$"
            guard let regex=try? NSRegularExpression(pattern:pattern,options:[.dotMatchesLineSeparators]) else { continue }
            let length=literals.reduce(0){$0+$1.count}
            templates.append((length,key,Template(regex:regex,anchor:literals.max(by:{$0.count<$1.count}) ?? "",values:values)))
        }
        // Most specific first: "{0} sets up {1}, who scores with {2}!" before "{0} scores with {1}!".
        table.templates=templates.sorted{$0.length != $1.length ? $0.length > $1.length : $0.key < $1.key}.map(\.template)
        return table
    }()
    private static let cache=NSCache<NSString,NSString>()
    private static let configure:Void = { cache.countLimit=4096 }()

    static func exact(_ english:String,_ language:Language) -> String? {
        guard let column=table.languages.firstIndex(of:language) else { return nil }
        return table.exact[english].flatMap { column < $0.count ? $0[column] : nil }
    }
    static func translate(_ english:String,_ language:Language) -> String {
        guard !english.isEmpty, let column=table.languages.firstIndex(of:language) else { return english }
        if let hit=table.exact[english], column < hit.count { return hit[column] }
        _ = configure
        let cacheKey="\(language.rawValue)|\(english)" as NSString
        if let hit=cache.object(forKey:cacheKey) { return hit as String }
        var result=english
        let range=NSRange(english.startIndex..., in:english)
        for template in table.templates where column < template.values.count {
            if !template.anchor.isEmpty && !english.contains(template.anchor) { continue }
            guard let match=template.regex.firstMatch(in:english,range:range) else { continue }
            var output=template.values[column]
            // Fill from the highest index down so "{1}" is not touched by "{10}".
            for index in stride(from:match.numberOfRanges-1,through:1,by:-1) {
                let value=Range(match.range(at:index),in:english).map{String(english[$0])} ?? ""
                output=output.replacingOccurrences(of:"{\(index-1)}",with:value)
            }
            result=output.replacingOccurrences(of:"{{",with:"{").replacingOccurrences(of:"}}",with:"}")
            break
        }
        cache.setObject(result as NSString,forKey:cacheKey)
        return result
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
            if let verified = MainlandPlayerNames.byID[id] ?? MainlandLeagueNames.byID[id] { return verified }
            return (usable(zh) ?? usable(zhHant)).map(ChineseScript.simplified.convert) ?? en
        case .zhHant:
            if let regional=usable(zhHant) { return regional }
            // Existing installations can open an old report or match draft without refreshing the roster.
            if id.hasPrefix("Q"),let regional=BundledTraditionalNames.byID[id] { return regional }
            return usable(zh).map(ChineseScript.traditional.convert) ?? en
        case .ja: return usable(ja) ?? en
        case .fr, .de, .es, .it, .pt, .ko:
            // Position names are interface text; people and clubs keep their own names.
            return self is PlayerPosition ? UICatalog.exact(en,l.resolved) ?? en : en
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
        "Q130316144": "洛伦佐·托里亚尼",
        // Joined after the 2026-12-02 check; the Wikidata label is the Hong Kong "赫捷臣".
        "Q111145131": "奥马里·哈钦森"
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
        // Some Wikidata place labels exist only in Traditional script.
        let chinese = language.resolved == .zh ? ChineseScript.simplified.convert(zh ?? "") : zh ?? ""
        // Catalog languages take the system's country name for the ISO code below.
        let translated = language.usesCatalog ? "" : language.text(chinese, name, ja ?? "")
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
            let action: (zh:String,en:String,ja:String)
            switch kind {
            case "shotVolume": action=("射门","Shot attempts","シュート")
            case "passInvolvement": action=("成功传球","Completed passes","パス成功本数")
            case "dribbleFrequency": action=("过人尝试","Take-on attempts","ドリブル突破の試行")
            case "longDistribution": action=("长传尝试","Long passes attempted","ロングパスの試行")
            case "crossing": action=("传中尝试","Crosses attempted","クロスの試行")
            case "chanceCreation": action=("关键传球","Key passes","キーパス")
            case "interceptionFrequency": action=("传球拦截","Pass interceptions","パスカット")
            default: return nil
            }
            switch direction {
            case "high": return language.text(action.zh+"较多","More "+action.en.lowercased(),action.ja+"が多い")
            case "low": return language.text(action.zh+"较少","Fewer "+action.en.lowercased(),action.ja+"が少ない")
            case "typical": return language.text(action.zh,action.en,action.ja)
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
/// Ratings of real matches out of 10 (Models/match-ratings.json, Tools/build-match-ratings.mjs):
/// fixture id, club id, player id. The club is the player's club on the day.
struct MatchRatingsFile: Codable {
    let format: Int
    let version: Int
    let fixtures: [String: [String: [String: Double]]]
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
/// Where each club finishes over thousands of played-out seasons (season-odds.js).
struct SeasonOdds: Codable, Equatable {
    struct Club: Codable, Equatable {
        let club:String
        let places:[Double]
        let points:Double
        let low,high:Int
        /// Chance of finishing in `place` or higher.
        func top(_ place:Int)->Double {places.prefix(place).reduce(0,+)}
        var relegated:Double {places.count>3 ? places.suffix(3).reduce(0,+) : 0}
    }
    struct Result: Codable, Equatable {let share:Double;let home,away:[Double]}
    struct Swing: Codable, Equatable {let fixture,home,away:String;let results:[Result]}
    let runs,left:Int
    let clubs:[Club]
    var swing:Swing?
    func club(_ id:String)->Club? {clubs.first{$0.club==id}}
    /// Chance of finishing in `place` or higher after the club wins, draws or loses its next
    /// match; nil where too few of the seasons went that way to say.
    func chances(_ id:String,top place:Int)->[Double?] {
        guard let swing,swing.results.count==3,swing.home==id || swing.away==id else{return []}
        let results=swing.home==id ? swing.results : swing.results.reversed()
        return results.map{r in
            Int((r.share*Double(runs)).rounded())<50 ? nil : (swing.home==id ? r.home : r.away).prefix(place).reduce(0,+)
        }
    }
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
    /// Chance of scoring when the shot was taken (shots only).
    var expectedGoals: Double?
    /// Metres from the winner's own goal line (tackles and interceptions only).
    var ownX: Int?
    /// The skill that beat the man (take-ons only): stepover, roulette, elastico or rainbow.
    var trick: String?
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
    if language.resolved == .en || language.usesCatalog, let last=full.split(separator:" ").last {return String(last)}
    return full
}

// BEGIN generated by Tools/mainland-names.mjs from Tools/mainland-player-names.tsv
private enum MainlandLeagueNames {
    static let byID: [String: String] = [
        "Q68607008": "查尔斯·德凯特莱尔", // Charles De Ketelaere
        "Q5241591": "达维德·扎帕科斯塔", // Davide Zappacosta
        "Q25409292": "埃利夫·埃尔马斯", // Eljif Elmas
        "Q18044401": "弗兰克·凯西", // Franck Kessié
        "Q59914562": "贾科莫·拉斯帕多里", // Giacomo Raspadori
        "Q60607725": "詹卢卡·加埃塔诺", // Gianluca Gaetano
        "Q22237703": "詹卢卡·斯卡马卡", // Gianluca Scamacca
        "Q109184766": "乔治·斯卡尔维尼", // Giorgio Scalvini
        "Q105127935": "伊萨克·希恩", // Isak Hien
        "Q141494241": "伊代莱", // Javison Idele
        "Q110320890": "乔纳森·罗", // Jonathan Rowe
        "Q86269576": "卡马尔丁·苏勒马纳", // Kamaldeen Sulemana
        "Q94723966": "拉扎尔·萨马尔季奇", // Lazar Samardžić
        "Q130545519": "贝尔纳斯科尼", // Lorenzo Bernasconi
        "Q64167417": "马尔科·卡尔内塞基", // Marco Carnesecchi
        "Q6757719": "马尔科·斯波尔蒂耶洛", // Marco Sportiello
        "Q14625183": "马里奥·帕沙利奇", // Mario Pašalić
        "Q64031898": "尼古拉·扎莱夫斯基", // Nicola Zalewski
        "Q28099191": "尼古拉·克尔斯托维奇", // Nikola Krstović
        "Q64009388": "奥迪隆·科苏努", // Odilon Kossounou
        "Q59914100": "拉乌尔·贝拉诺瓦", // Raoul Bellanova
        "Q136318830": "奥布里奇", // Relja Obrić
        "Q127914": "塞亚德·科拉希纳茨", // Sead Kolašinac
        "ATA-thomaspompei": "庞佩伊", // Thomas Pompei
        "Q107739292": "托马斯·克里斯滕森", // Thomas T. Kristensen
        "Q59150057": "埃德森", // Éderson
        "Q20066885": "阿尔乔姆·多夫比克", // Artem Dovbyk
        "Q97724521": "阿蒂尔·泰特", // Arthur Theate
        "Q124526287": "赫兰德", // Eivind Helland
        "Q66843837": "埃米尔·霍尔姆", // Emil Holm
        "Q15220993": "费德里科·贝尔纳代斯基", // Federico Bernardeschi
        "Q113367951": "埃内姆", // Jay Enem
        "Q26251603": "延斯·奥德高", // Jens Odgaard
        "Q24701050": "耶斯珀·卡尔松", // Jesper Karlsson
        "Q38198371": "胡安·米兰达", // Juan Miranda
        "Q47467341": "刘易斯·弗格森", // Lewis Ferguson
        "Q441426": "洛伦佐·德西尔维斯特里", // Lorenzo De Silvestri
        "BOL-marcolibra": "利布拉", // Marco Libra
        "Q100740623": "马丁·维蒂克", // Martin Vitík
        "BOL-massimopessina": "马西莫·佩西纳", // Massimo Pessina
        "Q44788": "马特奥·达米安", // Matteo Darmian
        "Q135479094": "阿蒙达赖因", // Mikel Amondarain
        "Q69408385": "纳迪尔·佐尔泰亚", // Nadir Zortea
        "Q99836889": "尼科洛·坎比亚吉", // Nicolò Cambiaghi
        "Q43976179": "尼科洛·卡萨莱", // Nicolò Casale
        "Q27914817": "尼古拉·莫罗", // Nikola Moro
        "Q108024285": "乌萨马·阿祖齐", // Oussama El Azzouzi
        "Q112304308": "拉希姆·阿尔哈桑", // Rahim Alhassane
        "Q27881421": "里卡多·奥索利尼", // Riccardo Orsolini
        "Q63244084": "罗伯托·皮科利", // Roberto Piccoli
        "Q105955422": "姆班古拉", // Samuel Mbangula
        "Q57242914": "托马索·波贝加", // Tommaso Pobega
        "Q63968167": "托尔比约恩·赫格姆", // Torbjørn Heggem
        "Q123575101": "哈波宁", // Ukko Happonen
        "Q8080968": "武卡什·斯科鲁普斯基", // Łukasz Skorupski
        "Q66466838": "亚当·奥伯特", // Adam Obert
        "Q20641475": "谢里", // Alen Sherri
        "Q20949250": "戴奥拉", // Alessandro Deiola
        "Q134346787": "罗马诺", // Alessandro Romano
        "CAG-alessandrosugamele": "苏加梅莱", // Alessandro Sugamele
        "Q91964356": "阿利乌·法德拉", // Alieu Fadera
        "Q16239746": "鲍里斯·拉杜诺维奇", // Boris Radunović
        "Q84247209": "丹尼尔·马尔蒂尼", // Daniel Maldini
        "CAG-demiakarakiri": "阿卡拉基里", // Demi Akarakiri
        "Q59914213": "埃利亚·卡普里莱", // Elia Caprile
        "Q69994764": "加布里埃莱·扎帕", // Gabriele Zappa
        "Q69997215": "杰纳罗·博雷利", // Gennaro Borrelli
        "Q110832821": "奥雷利奥", // Giuseppe Aurelio
        "Q18638184": "哈里·温克斯", // Harry Winks
        "CAG-ivansulev": "苏列夫", // Ivan Sulev
        "Q110624351": "法齐尼", // Jacopo Fazzini
        "Q136654968": "利泰塔", // Joseph Liteta
        "Q125698272": "胡安·罗德里格斯", // Juan Rodríguez
        "Q110114075": "凯文·卡洛斯", // Kevin Carlos
        "Q113997693": "普拉蒂", // Matteo Prati
        "Q64009899": "马蒂亚·费利奇", // Mattia Felici
        "Q30474499": "姆巴拉·恩佐拉", // Mbala Nzola
        "Q59914804": "米歇尔·阿多波", // Michel Adopo
        "CAG-nicolagrandu": "格兰杜", // Nicola Grandu
        "Q139254453": "保罗·门迪", // Paul Mendy
        "Q127706432": "科夫勒", // Raphael Kofler
        "Q108669013": "里卡多·切尔沃", // Riccardo Ciervo
        "Q135402391": "伊德里西", // Riyad Idrissi
        "Q15964494": "罗伯托·加利亚尔迪尼", // Roberto Gagliardini
        "CAG-sebastianodipaolo": "迪保罗", // Sebastiano Di Paolo
        "Q137767362": "特雷皮", // Yael Trepy
        "Q114840161": "马索兰", // Yanis Massolin
        "Q16648816": "耶里·米纳", // Yerry Mina
        "Q50073536": "菅原由势", // Yukinari Sugawara
        "Q123515762": "泽·佩德罗", // Zé Pedro
        "Q130603446": "拉赫多", // Adrian Lahdo
        "Q28973485": "阿尔贝托·多塞纳", // Alberto Dossena
        "Q55357101": "阿纳斯塔西奥斯·杜维卡斯", // Anastasios Douvikas
        "Q120509822": "阿萨内·迪奥", // Assane Diao
        "Q17198160": "爱德华多·戈尔达尼加", // Edoardo Goldaniga
        "Q121755935": "斯莫尔契奇", // Ivan Smolčić
        "Q121817143": "哈科沃·拉蒙", // Jacobo Ramón
        "Q113557117": "杰登·阿代", // Jayden Addai
        "Q34089943": "比泰", // Jean Butez
        "Q128809546": "赫苏斯·罗德里格斯", // Jesús Rodríguez Caraballo
        "Q115937785": "凯基", // Kaiki
        "COM-lorenzoginelli": "吉内利", // Lorenzo Ginelli
        "Q79058092": "卢卡斯·达库尼亚", // Lucas Da Cunha
        "Q47477260": "路易斯·米利亚", // Luis Milla Manzanares
        "Q211812": "马克·奥利弗·肯普夫", // Marc Oliver Kempf
        "Q107446975": "马丁·巴图里纳", // Martin Baturina
        "Q142022022": "帕帕乔利", // Matteo Papaccioli
        "Q121818389": "利贝拉利", // Mattia Liberali
        "Q3852953": "维戈里托", // Mauro Vigorito
        "Q55865033": "马克桑斯·卡克雷", // Maxence Caqueret
        "Q27889974": "莫伊斯·基恩", // Moise Kean
        "Q112338635": "马克西莫·佩罗内", // Máximo Perrone
        "Q111336539": "尼科·帕斯", // Nico Paz
        "Q141677758": "里卡多·卡萨诺", // Riccardo Cassano
        "Q56043276": "罗伯特·桑切斯", // Robert Sánchez
        "Q69991564": "萨穆埃莱·里奇", // Samuele Ricci
        "Q36696865": "特雷沃·查洛巴", // Trevoh Chalobah
        "Q116821409": "坎布瓦拉", // Willy Kambwala
        "Q75057147": "扬·科托", // Yan Couto
        "Q116681161": "亚历克斯·巴列", // Álex Valle
        "Q130361236": "阿利乌·恩吉", // Alieu Njie
        "Q117208045": "阿蒂尔·阿塔", // Arthur Atta
        "FIO-brandomazzeo": "马泽奥", // Brando Mazzeo
        "Q106691309": "谢尔·恩杜尔", // Cher Ndour
        "Q136038808": "伊纳奥·乌莱", // Christ Inao Oulaï
        "Q150268": "大卫·德赫亚", // David de Gea
        "Q24084221": "多多", // Domilson Cordeiro dos Santos
        "Q83643499": "法比亚诺·帕里西", // Fabiano Parisi
        "Q140065551": "克罗奇", // Federico Croci
        "Q123289726": "佛朗哥·马斯坦托诺", // Franco Mastantuono
        "Q60676442": "若昂·马里奥", // João Mário Neto Lopes
        "Q18812080": "卢卡·莱泽里尼", // Luca Lezzerini
        "Q58010154": "卢卡·拉涅里", // Luca Ranieri
        "Q63117980": "布雷夏尼尼", // Marco Brescianini
        "Q29427316": "马林·蓬格拉契奇", // Marin Pongračić
        "Q106308522": "马特奥·佩莱格里诺", // Mateo Pellegrino
        "Q56810114": "尼科洛·法焦利", // Nicolò Fagioli
        "Q66363735": "贝托", // Norberto Bercique Gomes Betuncal
        "Q51128205": "奥利弗·克里斯滕森", // Oliver Christensen
        "Q56289593": "佩德罗·贡萨尔维斯", // Pedro António Pereira Gonçalves
        "Q86835512": "拉杜·德拉古辛", // Radu Drăgușin
        "Q58174760": "里卡多·索蒂尔", // Riccardo Sottil
        "Q133801098": "维耶里", // Viery
        "Q133818258": "巴尔德佩尼亚斯", // Víctor Valdepeñas
        "Q100792975": "威尔弗里德·格诺托", // Wilfried Gnonto
        "Q115806025": "亚历克斯·希门尼斯", // Álex Jiménez
        "Q55713818": "阿莱克萨·泰尔齐奇", // Aleksa Terzić
        "Q60734883": "阿莱西奥·泽尔宾", // Alessio Zerbin
        "Q110494907": "安瓦尔·阿祖齐", // Anouar El Azzouzi
        "Q106266670": "奥约诺", // Anthony Oyono
        "Q107999124": "雷蒙多", // Antonio Raimondo
        "Q59914746": "本·拉辛·科内", // Ben Lhassine Kone
        "Q106542058": "伯尔利贾", // Daniel Bîrligea
        "Q113469390": "查托", // Enzo Tchato
        "Q124151324": "格杰米斯", // Farès Ghedjemis
        "Q20752635": "弗洛里安·格里利奇", // Florian Grillitsch
        "Q87758056": "杰利", // Francesco Gelli
        "Q131357489": "布拉卡利亚", // Gabriele Bracaglia
        "Q137598926": "加布里埃莱·卡尔瓦尼", // Gabriele Calvani
        "Q28729626": "卡洛", // Giacomo Calò
        "Q121778208": "克韦尔纳泽", // Giorgi Kvernadze
        "Q110493351": "奇塔迪尼", // Giorgio Cittadini
        "Q98046171": "蒙泰里西", // Ilario Monterisi
        "Q982975": "凯文·阿克波古马", // Kevin Akpoguma
        "Q124344630": "帕尔米萨尼", // Lorenzo Palmisani
        "Q120491938": "哈萨", // Luis Hasa
        "Q137605956": "奇凯拉", // Matteo Cichella
        "Q6789691": "皮塞里", // Matteo Pisseri
        "Q121509768": "奥马尔·法耶德", // Omar Fayed
        "Q108691113": "马西尼", // Patrizio Masini
        "Q30080273": "罗马诺·施密德", // Romano Schmid
        "Q119377811": "塞巴斯蒂亚诺·德普朗什", // Sebastiano Desplanches
        "Q123176679": "塞杜·菲尼", // Seydou Fini
        "Q64929968": "博布切克", // Tomáš Bobček
        "Q106823739": "维斯多姆·埃米", // Wisdom Amey
        "GEN-adamzulevic": "祖莱维奇", // Adam Žulevič
        "Q135422413": "德贝内代蒂", // Alessandro Debenedetti
        "Q125925137": "马尔坎达利", // Alessandro Marcandalli
        "Q135395465": "阿莫林", // Alexsandro Amorim de Freitas Filho
        "Q140855682": "敦比亚", // Chec Bebel Doumbia
        "Q98815258": "科迪·德拉梅", // Cody Drameh
        "Q64009408": "索马里瓦", // Daniele Sommariva
        "Q118347581": "普奇卡", // David Puczka
        "Q27995699": "吉布里尔·索乌", // Djibril Sow
        "GEN-edoardomeconi": "梅科尼", // Edoardo Meconi
        "Q105591986": "埃利亚斯·哈维尔", // Elias Havel
        "GEN-ernestaslysionok": "利西奥诺克", // Ernestas Lysionok
        "Q138328477": "迈希特里", // Ethan Meichtry
        "Q64224732": "施托尔茨", // Franz Stolz
        "GEN-gabrielepessolani": "佩索拉尼", // Gabriele Pessolani
        "GEN-gianlucarossi": "詹卢卡·罗西", // Gianluca Rossi
        "Q43559571": "朱尼尔·特拉奥雷", // Hamed Junior Traoré
        "Q121820432": "昆卡", // Hugo Cuenca
        "Q39161128": "约翰·巴斯克斯", // Johan Vázquez
        "GEN-joinuredini": "努雷迪尼", // Joi Nuredini
        "Q69691627": "儒尼奥尔·梅西亚斯", // Junior Messias
        "Q36318897": "尤斯廷·拜洛", // Justin Bijlow
        "Q18426157": "金斯利·埃希齐布埃", // Kingsley Ehizibue
        "Q30330390": "莱奥·厄斯蒂高", // Leo Østigård
        "Q64896366": "洛伦佐·科隆博", // Lorenzo Colombo
        "GEN-lorenzogagliardi": "加利亚尔迪", // Lorenzo Gagliardi
        "Q131796025": "文图里诺", // Lorenzo Venturino
        "GEN-mamedidoucoure": "马梅迪·杜库雷", // Mamedi Doucouré
        "GEN-marcelovaz": "马塞洛·瓦斯", // Marcelo Vaz
        "Q100271093": "米塔伊", // Mario Mitaj
        "Q108297713": "米卡埃尔·埃吉尔·埃勒特森", // Mikael Egill Ellertsson
        "Q57315517": "米卢廷·奥斯马伊奇", // Milutin Osmajić
        "Q52158000": "莫滕·弗伦德鲁普", // Morten Frendrup
        "Q131693296": "小罗比尼奥", // Robinho Júnior
        "Q139244033": "维亚费", // Samuel Wiafe
        "Q114390965": "奥托阿", // Sebastian Otoa
        "GEN-simonecalvani": "西莫内·卡尔瓦尼", // Simone Calvani
        "Q7606487": "斯特凡诺·萨贝利", // Stefano Sabelli
        "Q12984": "斯特凡·埃尔·沙拉维", // Stephan El Shaarawy
        "Q108188237": "托马索·巴尔丹齐", // Tommaso Baldanzi
        "GEN-tommasopittino": "皮蒂诺", // Tommaso Pittino
        "Q106200290": "维蒂尼亚", // Vítor Oliveira
        "Q115110251": "亚历山大·斯坦科维奇", // Aleksandar Stanković
        "Q28561068": "亚历山德罗·巴斯托尼", // Alessandro Bastoni
        "Q106776925": "安迪·迪乌夫", // Andy Diouf
        "Q101067809": "博尼", // Ange-Yoan Bonny
        "Q19599124": "邦雅曼·帕瓦尔", // Benjamin Pavard
        "Q56223006": "卡洛斯·奥古斯托", // Carlos Augusto
        "Q59913917": "柯蒂斯·琼斯", // Curtis Jones
        "Q56222532": "杰德·斯彭斯", // Djed Spence
        "Q20204829": "费德里科·迪马尔科", // Federico Dimarco
        "Q119237165": "弗朗切斯科·皮奥·埃斯波西托", // Francesco Pio Esposito
        "Q763465": "哈坎·恰尔汗奥卢", // Hakan Çalhanoğlu
        "Q196219": "亨里克·姆希塔良", // Henrikh Mkhitaryan
        "Q18600395": "伊万·普罗韦德尔", // Ivan Provedel
        "Q2025900": "约翰·斯通斯", // John Stones
        "Q63384393": "何塞普·马丁内斯", // Josep Martínez
        "Q21484126": "劳塔罗·马丁内斯", // Lautaro Martínez
        "Q85782624": "路易斯·恩里克", // Luis Henrique
        "Q19938984": "曼努埃尔·阿坎吉", // Manuel Akanji
        "Q19903718": "马库斯·图拉姆", // Marcus Thuram
        "Q137698750": "拉韦利", // Matteo Lavelli
        "Q20090225": "尼科洛·巴雷拉", // Nicolò Barella
        "Q120907522": "佩塔尔·苏契奇", // Petar Sučić
        "Q7197034": "彼得·泽林斯基", // Piotr Zieliński
        "Q13101126": "拉斐尔·迪詹纳罗", // Raffaele Di Gennaro
        "Q43769705": "扬·奥雷尔·比塞克", // Yann Aurel Bisseck
        "Q69656941": "安德烈亚·坎比亚索", // Andrea Cambiaso
        "Q137231": "阿尔卡迪乌什·米利克", // Arkadiusz Milik
        "Q140265080": "西多夫·奥乌苏", // Augusto Seedorf Owusu
        "Q38693097": "格莱松·布雷默", // Bremer
        "Q2742115": "卡洛·平索里奥", // Carlo Pinsoglio
        "Q15830919": "达尼埃莱·鲁加尼", // Daniele Rugani
        "Q28363823": "道格拉斯·路易斯", // Douglas Luiz
        "Q42303600": "埃东·泽格罗瓦", // Edon Zhegrova
        "Q108491198": "费德里科·加蒂", // Federico Gatti
        "JUV-filippopagnucco": "帕尼乌科", // Filippo Pagnucco
        "Q99617367": "弗朗西斯科·孔塞桑", // Francisco Conceição
        "Q44083681": "古列尔莫·维卡里奥", // Guglielmo Vicario
        "Q128895710": "埃卡托尔", // Jeff Ekhator
        "Q21573188": "琼·卢库米", // Jhon Lucumí
        "Q104820962": "胡安·卡瓦尔", // Juan Cabal
        "Q118571544": "奥博阿沃杜奥", // Justin Oboavwoduo
        "Q20925240": "热雷米·博加", // Jérémie Boga
        "Q56441182": "卡米尔·格拉巴拉", // Kamil Grabara
        "Q113184832": "凯南·伊尔迪兹", // Kenan Yıldız
        "Q130741313": "克里姆·阿拉伊贝戈维奇", // Kerim Alajbegović
        "Q58465451": "克弗伦·图拉姆", // Khéphren Thuram
        "Q35851317": "劳埃德·凯利", // Lloyd Kelly
        "Q23899393": "曼努埃尔·洛卡特利", // Manuel Locatelli
        "Q62657": "内托", // Neto
        "Q84158344": "尼克·沃尔特马德", // Nick Woltemade
        "Q43381082": "尼古拉斯·冈萨雷斯", // Nicolás González
        "Q104877690": "帕普·马塔尔·萨尔", // Pape Matar Sarr
        "Q98815671": "皮埃尔·卡卢卢", // Pierre Kalulu
        "Q59655998": "兰德尔·科洛·穆阿尼", // Randal Kolo Muani
        "JUV-stefanoturco": "图尔科", // Stefano Turco
        "Q39498277": "蒂恩·库普迈纳斯", // Teun Koopmeiners
        "Q29998966": "韦斯顿·麦肯尼", // Weston McKennie
        "Q50628268": "泽基·切利克", // Zeki Çelik
        "Q16234793": "亚当·马鲁西奇", // Adam Marušić
        "Q121549185": "普日博雷克", // Adrian Przyborek
        "Q21171299": "阿尔贝特·格维兹门松", // Albert Guðmundsson
        "Q130545737": "富拉内托", // Alessio Furlanetto
        "Q795017": "阿莱西奥·罗马尼奥利", // Alessio Romagnoli
        "Q19871936": "阿方索·佩德拉萨", // Alfonso Pedraza
        "Q27981508": "皮纳蒙蒂", // Andrea Pinamonti
        "Q140820429": "加拉西", // Bruno Galassi
        "Q47088449": "赫里斯托斯·曼达斯", // Christos Mandas
        "Q23817858": "达尼尔霍·多基", // Danilho Doekhi
        "Q15951287": "达尼洛·卡塔尔迪", // Danilo Cataldi
        "Q55366763": "达维德·弗拉泰西", // Davide Frattesi
        "LAZ-daviderenzetti": "伦泽蒂", // Davide Renzetti
        "Q38218627": "迪奥戈·莱特", // Diogo Leite
        "Q137906799": "爱德华多·莫塔", // Edoardo Motta
        "LAZ-federicoserra": "费德里科·塞拉", // Federico Serra
        "Q130416078": "菲利佩·博尔东", // Filipe Bordon
        "Q98959093": "菲萨约·德莱-巴希鲁", // Fisayo Dele-Bashiru
        "Q70007561": "古斯塔夫·伊萨克森", // Gustav Isaksen
        "Q98592909": "约瑟普·舒塔洛", // Josip Šutalo
        "Q57457130": "肯尼斯·泰勒", // Kenneth Taylor
        "Q56754409": "卢卡·佩莱格里尼", // Luca Pellegrini
        "Q29558961": "曼努埃尔·拉扎里", // Manuel Lazzari
        "Q108312337": "马泰奥·坎切列里", // Matteo Cancellieri
        "Q28968068": "马蒂亚·扎卡尼", // Mattia Zaccagni
        "Q18719399": "穆罕默德·法雷斯", // Mohamed Farès
        "Q74105143": "尼科洛·罗维拉", // Nicolò Rovella
        "Q60676459": "努诺·塔瓦雷斯", // Nuno Tavares
        "Q113787260": "普罗夫斯高", // Oliver Provstgaard
        "Q1914940": "帕特里克", // Patricio Gabarrón
        "Q116972162": "雷达·贝拉亚内", // Reda Belahyane
        "LAZ-ricardobordon": "里卡多·博尔东", // Ricardo Bordon
        "Q105268643": "罗马诺·弗洛里亚尼·墨索里尼", // Romano Floriani Mussolini
        "Q108783669": "诺斯林", // Tijjani Noslin
        "LAZ-valeriofarcomeni": "法尔科梅尼", // Valerio Farcomeni
        "Q99432331": "博尔贝伊", // Alexandru Borbei
        "Q129167404": "阿里·登贝莱", // Ali Dembélé
        "Q109462442": "阿马尔·法塔赫", // Amar Fatah
        "Q66382853": "安东尼诺·加洛", // Antonino Gallo
        "LEC-christianlupo": "卢波", // Christian Lupo
        "Q98930014": "恩达巴", // Corrie Ndaba
        "Q114007856": "达尼洛·韦加", // Danilo Veiga
        "LEC-divineonyemachi": "奥涅马奇", // Divine Onyemachi
        "Q128430948": "伊莱贾·斯科特", // Elijah Scott
        "Q113389170": "加比·让", // Gaby Jean
        "LEC-hjaltelrke": "莱尔克", // Hjalte Lærke
        "Q29081863": "伊万·伊利奇", // Ivan Ilić
        "Q99646038": "西贝尔特", // Jamil Siebert
        "Q99674396": "乔尔·蒙泰罗", // Joël Monteiro
        "Q109116256": "基亚隆达·加斯帕尔", // Kialonda Gaspar
        "Q62056421": "科南·恩德里", // Konan N'Dri
        "Q65675678": "拉梅克·班达", // Lameck Banda
        "Q20949218": "拉萨纳·库利巴利", // Lassana Coulibaly
        "Q31762810": "布莱韦", // Marco Bleve
        "LEC-marlonubani": "乌巴尼", // Marlon Ubani
        "Q124633002": "梅东·贝里沙", // Medon Berisha
        "Q107743711": "穆罕默德·卡巴", // Mohamed Kaba
        "LEC-nikokovac": "尼科·科瓦奇", // Niko Kovač
        "Q106415341": "什图利奇", // Nikola Štulić
        "Q123353604": "奥拉夫·霍尔特", // Olaf Gorter
        "Q101246957": "奥姆里·甘德尔曼", // Omri Gandelman
        "Q111128401": "乌马尔·恩戈姆", // Oumar Ngom
        "Q134487191": "欧文·夸西", // Owen Kouassi
        "Q125179618": "帕科·埃斯特万", // Paco Esteban
        "LEC-plamenpenev": "佩内夫", // Plamen Penev
        "Q113376200": "萨迪克·福法纳", // Sadik Fofana
        "Q63111660": "皮耶罗蒂", // Santiago Pierotti
        "Q130453642": "蒂亚戈·加布里埃尔", // Tiago Gabriel
        "Q40848615": "威廉·戈贝尔斯", // Willem Geubbels
        "Q22004248": "弗拉迪米罗·法尔科内", // Wladimiro Falcone
        "Q57017503": "优素福·马利赫", // Youssef Maleh
        "Q130545732": "巴昆", // Adam Bakoune
        "MON-aljazstrajnar": "斯特赖纳尔", // Aljaž Strajnar
        "Q96617433": "安德烈亚·卡尔博尼", // Andrea Carboni
        "Q64031831": "安德烈亚·科尔帕尼", // Andrea Colpani
        "Q59352209": "西里尔·恩贡格", // Cyril Ngonge
        "Q24451806": "达尼·莫塔", // Dany Mota
        "Q59914667": "登巴·蒂亚姆", // Demba Thiam
        "Q116788482": "阿金桑米罗", // Ebenezer Akinsanmiro
        "Q130545741": "库阿迪奥", // Eddy Kouadio
        "Q71735627": "塞瓦略斯", // Exequiel Zeballos
        "Q135395605": "古斯塔沃·巴雷拉", // Gustavo Varela
        "Q23047466": "伊迪萨·图雷", // Idrissa Touré
        "Q122114003": "齐奥乌科夫斯基", // Jan Ziółkowski
        "Q133866377": "杰伊·罗宾逊", // Jay Robinson
        "Q14945895": "凯塔·巴尔德", // Keita Balde
        "Q130371386": "凯文·马丁斯", // Kevin Martins
        "Q139923266": "莱昂纳多·科隆博", // Leonardo Colombo
        "Q133289044": "卢凯西", // Lorenzo Lucchesi
        "Q135440599": "福埃-翁多阿", // Manga Foe-Ondoa
        "Q141158470": "穆特", // Mathis Mout
        "Q21622362": "马泰奥·佩西纳", // Matteo Pessina
        "Q65553869": "迈克尔·福洛伦绍", // Michael Folorunsho
        "Q108816588": "特恩奎斯特", // Noel Törnqvist
        "Q121032001": "奥马里·福森", // Omari Forson
        "Q42888251": "丘里亚", // Patrick Ciurria
        "Q28377792": "帕特里克·库特罗内", // Patrick Cutrone
        "Q81003636": "曼加斯", // Ricardo Mangas
        "Q113414679": "戈格利奇泽", // Saba Goglichidze
        "Q28976858": "比林代利", // Samuele Birindelli
        "Q52088347": "瓦伦丁·安托夫", // Valentin Antov
        "MON-yvanmaye": "马耶", // Yvan Maye
        "Q51389133": "亚历山德罗·布翁焦尔诺", // Alessandro Buongiorno
        "Q21622039": "亚历克斯·梅雷特", // Alex Meret
        "Q134055641": "阿利松·桑托斯", // Alisson Santos
        "Q16147481": "阿米尔·拉赫马尼", // Amir Rrahmani
        "Q21039587": "弗兰克·安古伊萨", // André-Frank Zambo Anguissa
        "Q135336407": "韦尔加拉", // Antonio Vergara
        "Q57704058": "伯努瓦·巴迪亚西勒", // Benoît Badiashile
        "Q42847487": "比利·吉尔摩", // Billy Gilmour
        "Q130295509": "法瓦苏利", // Costantino Favasuli
        "Q27801691": "戴维·内雷斯", // David Neres
        "Q111944826": "若瓦内", // Giovane Santana do Nascimento
        "Q14831282": "乔瓦尼·迪洛伦佐", // Giovanni Di Lorenzo
        "Q357984": "凯文·德布劳内", // Kevin De Bruyne
        "Q6526099": "莱昂纳多·斯皮纳佐拉", // Leonardo Spinazzola
        "Q105620383": "洛伦佐·卢卡", // Lorenzo Lucca
        "Q130545770": "马里亚努奇", // Luca Marianucci
        "Q23679804": "马蒂亚斯·奥利韦拉", // Mathías Olivera
        "Q6789694": "马泰奥·波利塔诺", // Matteo Politano
        "Q20740730": "尼基塔·孔蒂尼", // Nikita Contini Baranovsky
        "Q29441778": "诺亚·朗", // Noa Lang
        "Q114222941": "拉法·马林", // Rafael Marín Zamora
        "Q66467324": "拉斯穆斯·霍伊伦", // Rasmus Højlund
        "Q40854589": "萨姆·博克马", // Sam Beukema
        "Q29624459": "斯科特·麦克托米奈", // Scott McTominay
        "Q7599020": "斯坦尼斯拉夫·洛博特卡", // Stanislav Lobotka
        "Q17517223": "瓦尼亚·米林科维奇-萨维奇", // Vanja Milinković-Savić
        "PAR-abdoukonate": "阿卜杜·科纳特", // Abdou Konaté
        "Q113559374": "阿卜杜拉耶·恩迪亚耶", // Abdoulaye Ndiaye
        "Q56809124": "阿德里安·贝尔纳贝", // Adrián Bernabé
        "Q111020508": "亚历山德罗·奇尔卡蒂", // Alessandro Circati
        "PAR-alessandromazzocchi": "马佐基", // Alessandro Mazzocchi
        "Q116980096": "克雷马斯基", // Benjamin Cremaschi
        "Q118208067": "奥尔多涅斯", // Christian Ordoñez
        "Q106980731": "达维德·罗梅罗", // David Romero
        "Q15830968": "迭戈·卡洛斯", // Diego Carlos
        "Q140855718": "德罗布尼奇", // Dominik Drobnič
        "Q108694799": "科尔维", // Edoardo Corvi
        "Q84522640": "埃尔·比拉尔·图雷", // El Bilal Touré
        "Q102156391": "埃马努埃莱·瓦莱里", // Emanuele Valeri
        "Q64433039": "德尔普拉托", // Enrico Delprato
        "Q111345962": "弗兰科·卡尔博尼", // Franco Carboni
        "Q140046722": "达法拉", // Giovanni Daffara
        "Q113997600": "乔瓦尼·法比安", // Giovanni Fabbian
        "Q58303861": "汉斯·尼科鲁西", // Hans Nicolussi
        "Q64009227": "劳塔罗·瓦伦蒂", // Lautaro Valenti
        "Q106095219": "曼德拉·凯塔", // Mandela Keita
        "Q124021747": "特罗伊洛", // Mariano Troilo
        "Q111344591": "弗里甘", // Matija Frigan
        "Q137999711": "埃尔费日", // Nesta Elphege
        "Q130260178": "奥斯曼·迪亚洛", // Ousmane Diallo
        "Q42393756": "蓬图斯·阿尔姆奎斯特", // Pontus Almqvist
        "Q126365043": "库达", // Rachid Kouda
        "Q136032582": "布里奇吉", // Sascha Britschgi
        "Q59914389": "吉多蒂", // Simone Ghidotti
        "Q140048541": "隆塔尼", // Simone Lontani
        "Q135854952": "德马尔蒂斯", // Thomás De Martis
        "Q23707676": "文森特·谢罗", // Vincent Sierro
        "Q126290460": "迪农齐奥", // Alessandro Di Nunzio
        "Q133189496": "安东尼奥·阿雷纳", // Antonio Arena
        "Q4241246": "布莱恩·克里斯坦特", // Bryan Cristante
        "Q119292800": "吉拉尔迪", // Daniele Ghilardi
        "Q112658054": "德维斯·巴斯克斯", // Devis Vásquez
        "Q63966349": "德维内·伦施", // Devyne Rensch
        "Q24084301": "唐耶尔·马伦", // Donyell Malen
        "Q141169429": "卢利", // Emanuele Lulli
        "Q28971436": "埃万·恩迪卡", // Evan Ndicka
        "Q28973528": "詹卢卡·曼奇尼", // Gianluca Mancini
        "Q131905664": "德马尔齐", // Giorgio De Marzi
        "Q109605287": "康斯坦丁诺斯·库里拉基斯", // Konstantinos Koulierakis
        "Q50233588": "莱昂纳多·巴莱尔迪", // Leonardo Balerdi
        "Q19773058": "洛伦佐·佩莱格里尼", // Lorenzo Pellegrini
        "Q64029237": "马努·科内", // Manu Koné
        "Q20719582": "马里奥·埃尔莫索", // Mario Hermoso Canseco
        "Q285684": "马特恩·德鲁恩", // Marten de Roon
        "Q107075915": "马蒂亚斯·苏莱", // Matías Soulé
        "Q38245742": "米莱·斯维拉尔", // Mile Svilar
        "Q22082590": "纳韦尔·莫利纳", // Nahuel Molina
        "Q118188838": "皮西利", // Niccolò Pisilli
        "Q166317": "保罗·迪巴拉", // Paulo Dybala
        "Q18156147": "皮耶路易吉·戈利尼", // Pierluigi Gollini
        "Q122733082": "罗德里戈·莫拉", // Rodrigo Mora
        "Q108114747": "圣地亚哥·卡斯特罗", // Santiago Castro
        "Q110882542": "韦斯利·弗兰萨", // Wesley França
        "SAS-alessandrodibitonto": "迪比通托", // Alessandro Di Bitonto
        "Q66382861": "吉翁", // Andrea Ghion
        "Q55956044": "穆里奇", // Arijanet Muric
        "Q58009580": "阿尔芒·洛里昂特", // Armand Laurienté
        "Q110062672": "本哈明·多明格斯", // Benjamín Domínguez
        "Q66360942": "奥登塔尔", // Cas Odenthal
        "Q109924046": "克里斯蒂安·沃尔帕托", // Cristian Volpato
        "Q30113960": "博洛卡", // Daniel Boloca
        "Q131322446": "巴科拉", // Darryl Bakola
        "Q348407": "多梅尼科·贝拉尔迪", // Domenico Berardi
        "Q17612806": "杜耶·查莱塔-察尔", // Duje Ćaleta-Car
        "Q126486934": "皮耶拉尼奥洛", // Edoardo Pieragnolo
        "Q96201194": "法利·坎德", // Fali Candé
        "Q102179091": "莱森", // Fedde Leysen
        "SAS-gabrielkulla": "库拉", // Gabriel Kulla
        "Q59914591": "贾科莫·萨塔利诺", // Giacomo Satalino
        "Q115053509": "苏莱马纳", // Ibrahim Sulemana
        "Q67539138": "伊尼亚斯·范德布伦普特", // Ignace Van Der Brempt
        "Q111009946": "伊斯梅尔·科内", // Ismaël Koné
        "Q52348645": "杰伊·伊泽斯", // Jay Idzes
        "Q97993835": "乔什·多伊格", // Josh Doig
        "Q107362893": "基伦·鲍伊", // Kieron Bowie
        "Q61721648": "克里斯蒂安·托斯特维特", // Kristian Thorstvedt
        "Q109659684": "谢勒鲁普", // Laurs Skjellerup
        "Q116913651": "卢卡·利帕尼", // Luca Lipani
        "Q297603": "内马尼亚·马蒂奇", // Nemanja Matić
        "Q44188079": "皮耶里尼", // Nicholas Pierini
        "Q97570439": "奥夫拉多尔", // Rafael Obrador
        "Q58756940": "瓦卢凯维奇", // Sebastian Walukiewicz
        "Q62076054": "塞巴斯蒂亚诺·埃斯波西托", // Sebastiano Esposito
        "Q135911299": "钦奎格拉诺", // Simone Cinquegrano
        "Q59914648": "图拉蒂", // Stefano Turati
        "SAS-tommasomacchioni": "马基奥尼", // Tommaso Macchioni
        "Q116194607": "阿季奇", // Vasilije Adžić
        "Q53450103": "卡恰马尼", // Alessio Cacciamani
        "TOR-andrealuongo": "卢翁戈", // Andrea Luongo
        "Q26251753": "阿尔迪安·伊斯迈利", // Ardian Ismajli
        "Q112081015": "切萨雷·卡萨德伊", // Cesare Casadei
        "Q18683792": "切·亚当斯", // Ché Adams
        "Q824938": "克里斯蒂亚诺·比拉吉", // Cristiano Biraghi
        "Q61978222": "丹尼尔·布拉干萨", // Daniel Bragança
        "Q136118192": "马斯卡尔迪", // Diego Mascardi
        "Q577481": "杜万·萨帕塔", // Duván Zapata
        "Q110486415": "埃米尔汉·伊尔汗", // Emirhan İlkhan
        "Q24052364": "埃拉伊·居马尔特", // Eray Cömert
        "Q60842316": "佛朗哥·伊斯拉埃尔", // Franco Israel
        "Q108215572": "奥里斯塔尼奥", // Gaetano Oristanio
        "Q6439494": "乔瓦尼·西蒙尼", // Giovanni Simeone
        "Q115300322": "吉内蒂斯", // Gvidas Gineitis
        "Q104602629": "基安·菲茨-吉姆", // Kian Fitz-Jim
        "TOR-laposiviero": "西维耶罗", // Lapo Siviero
        "Q23893097": "卢卡斯·佩里", // Lucas Estella Perri
        "TOR-manuelcarrascosa": "卡拉斯科萨", // Manuel Carrascosa
        "Q59268631": "马库斯·佩德森", // Marcus Holmgren Pedersen
        "Q83264648": "内森·帕特森", // Nathan Patterson
        "Q135402289": "福尔蒂尼", // Niccolò Fortini
        "Q17501875": "尼古拉·弗拉希奇", // Nikola Vlašić
        "Q122979479": "科穆佐", // Pietro Comuzzo
        "Q28051511": "彼得罗·佩莱格里", // Pietro Pellegri
        "Q106030853": "贝尔加利", // Rafik Belghali
        "Q666506": "里卡多·罗德里格斯", // Ricardo Rodriguez
        "Q18402294": "罗兰多·曼德拉戈拉", // Rolando Mandragora
        "Q56539556": "桑德罗·库莱诺维奇", // Sandro Kulenović
        "Q38977285": "萨乌尔·科科", // Saúl Coco
        "Q68603852": "蒂诺·安乔林", // Tino Anjorin
        "Q56257819": "扎卡里亚·阿布赫拉尔", // Zakaria Aboukhlal
        "TOR-zalankugyela": "库杰拉", // Zalán Kugyela
        "Q137187368": "阿卜杜拉耶·卡马拉", // Abdoulaye Camara
        "Q18619158": "亚当·布克萨", // Adam Buksa
        "Q108616460": "亚历山德罗·扎诺利", // Alessandro Zanoli
        "Q113170833": "姆罗泽克", // Bartosz Mrozek
        "Q2057994": "克里斯蒂安·卡巴塞勒", // Christian Kabasele
        "Q941852": "达尼埃莱·帕代利", // Daniele Padelli
        "Q31981": "大卫·阿拉巴", // David Alaba
        "UDI-davidpejicic": "佩伊契奇", // David Pejičić
        "UDI-edoardopiana": "皮亚纳", // Edoardo Piana
        "Q30103130": "恩佐·埃博斯", // Enzo Ebosse
        "Q36641637": "吉奥尔吉·查克韦塔泽", // Giorgi Chakvetadze
        "UDI-giuliovinciati": "温恰蒂", // Giulio Vinciati
        "Q18044346": "哈桑·卡马拉", // Hassane Kamara
        "Q122874530": "伊德里萨·盖伊", // Idrissa Gueye
        "Q28059306": "雅库布·彼得罗夫斯基", // Jakub Piotrowski
        "Q110714297": "阿班克瓦", // James Abankwah
        "Q16633144": "耶斯珀·卡尔斯特伦", // Jesper Karlström
        "Q122037096": "阿里萨拉", // Juan David Arizala
        "Q51796228": "尤尔亨·埃克伦坎普", // Jurgen Ekkelenkamp
        "Q28465214": "凯南·戴维斯", // Keinan Davis
        "Q121086658": "拉扎尔·约万诺维奇", // Lazar Jovanović
        "Q118414966": "列侬·米勒", // Lennon Miller
        "Q66700393": "马杜卡·奥科耶", // Maduka Okoye
        "Q130385243": "马泰奥·帕尔马", // Matteo Palma
        "Q18589243": "梅尔吉姆·沃伊沃达", // Mërgim Vojvoda
        "Q110984652": "贝尔托拉", // Nicolò Bertola
        "Q28974273": "尼科洛·扎尼奥洛", // Nicolò Zaniolo
        "Q99231391": "奥伊尔·萨拉加", // Oier Zarraga
        "Q42907495": "乌马尔·索莱", // Oumar Solet
        "Q19862001": "桑迪·洛夫里奇", // Sandi Lovrić
        "Q115186979": "乌奈·戈麦斯", // Unai Gómez
        "Q51339710": "瓦昆·伊苏夫·巴约", // Vakoun Issouf Bayo
        "Q62059870": "阿科尔·亚当斯", // Akor Adams
        "Q121271905": "阿尔比翁·拉赫马尼", // Albion Rrahmani
        "Q136756913": "阿莱·戈梅斯", // Ale Gomes
        "Q141271144": "波齐", // Alessio Pozzi
        "Q151518": "阿尔弗雷德·邓肯", // Alfred Duncan
        "Q66382854": "阿多兰特", // Andrea Adorante
        "Q125885075": "埃诺", // Antoine Hainaut
        "Q63364037": "阿梅尔·贝拉-科查普", // Armel Bella-Kotchap
        "Q60791975": "巴尔托尔·弗兰伊奇", // Bartol Franjić
        "Q117243070": "利格", // Calixte Ligue
        "Q98929151": "菲利普·斯坦科维奇", // Filip Stanković
        "Q51455020": "詹卢卡·布西奥", // Gianluca Busio
        "Q58215731": "约翰·耶博阿", // John Yeboah
        "Q117730926": "申蒂安", // Joël Schingtienne
        "Q454910": "胡安·赫苏斯", // Juan Jesus
        "Q42909631": "基克·佩雷斯", // Kike Pérez Muñoz
        "Q133801107": "利斯曼", // Kornel Lisman
        "Q124666675": "拉明·达博", // Lamine Dabo
        "Q37305729": "利昂·劳贝尔巴赫", // Lion Lauberbach
        "VEN-lorenzoberardi": "洛伦佐·贝拉尔迪", // Lorenzo Berardi
        "Q21055339": "洛伦佐·蒙蒂波", // Lorenzo Montipò
        "Q27921588": "马林·什韦尔科", // Marin Šverko
        "Q136129942": "达加索", // Matteo Dagasso
        "Q29001672": "格兰迪", // Matteo Grandi
        "Q123735549": "马蒂亚斯·莫雷诺", // Matías Agustín Moreno
        "Q43886448": "帕斯夸莱·马佐基", // Pasquale Mazzocchi
        "Q120389429": "哈尔哈尔", // Redouane Halhal
        "Q105955048": "萨格拉多", // Richie Sagrado
        "Q14964792": "里奇西亚诺·哈普斯", // Ridgeciano Haps
        "Q135196894": "鲁法伊·穆罕默德", // Rufai Mohammed
        "VEN-saadelhaddad": "哈达德", // Saad El Haddad
        "Q58215762": "西蒙·索姆", // Simon Sohm
        "Q67402231": "帕纳达", // Simone Panada
        "Q59306442": "蒂埃里·科雷亚", // Thierry Alberto Correia
        "Q21063639": "托马·巴希奇", // Toma Bašić
        "VEN-tonifernandez": "托尼·费尔南德斯", // Toni Fernández
        "Q70755514": "赫尔加松", // Þórir Jóhann Helgason
    ]
}
// END generated mainland names
