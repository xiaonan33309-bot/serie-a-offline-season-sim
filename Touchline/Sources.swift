import Foundation
import CryptoKit

struct MatchStartSources {
    var fixtures: () async throws -> Payload = HTTP.fixtures
    var calendar: () async throws -> (Payload, Date?) = HTTP.calendar
    var assistLeaders: () async throws -> Payload = HTTP.assistLeaders
    var bookings: ([String]) async throws -> Payload = HTTP.bookings
    var clubMatchReports: ([String]) async throws -> Payload = HTTP.clubMatchReports
    var wikiItems: ([String]) async throws -> [String: String] = HTTP.wikiItems
    var manifest: () async throws -> (String, String, URL) = HTTP.manifest
    var policyManifest: () async throws -> ModelManifest = HTTP.policyManifest
    var download: (URL) async throws -> Data = { try await HTTP.fetch($0).data }
    var clock: () async throws -> Date = HTTP.trustedTime
    var labels: ([String]) async throws -> Payload = HTTP.labels
    var biographies: ([String]) async -> HTTP.Biographies = HTTP.playerBiographies
    var token: () -> String? = { Credential.read() }
    var licensedFixture: (FootballSource, Int) async throws -> (Payload, Date?) = { try await $0.fixture($1) }
}

/// What Models/manifest.json publishes: the match policy, the player ratings, real absences
/// and the ratings of real matches.
struct ModelManifest {
    struct Entry { let version: Int; let sha256: String; let url: URL }
    var policy: Entry?
    var players: Entry?
    var availability: Entry?
    var matchRatings: Entry?
}
struct Response {
    let data: Data
    let date: Date?
    func json() throws -> Payload {
        guard let item=try JSONSerialization.jsonObject(with:data) as? Payload else {throw GameError.message("source")}
        return item
    }
}
struct HTTP {
    static func fetch(_ url: URL, token: String? = nil, head:Bool=false) async throws -> Response {
        var request=URLRequest(url:url,cachePolicy:.reloadIgnoringLocalCacheData,timeoutInterval:head ? 8:25)
        if head {request.httpMethod="HEAD";request.setValue("no-cache",forHTTPHeaderField:"Cache-Control")}
        request.setValue("TouchlineFootball/0.1 (iOS; Serie A)",forHTTPHeaderField:"User-Agent")
        if let token {
            guard url.scheme=="https",url.host=="api.sportmonks.com" else {throw GameError.message("source")}
            request.setValue(token,forHTTPHeaderField:"Authorization")
        }
        let (data,raw)=try await URLSession.shared.data(for:request)
        guard let response=raw as? HTTPURLResponse else{throw GameError.message("source")}
        switch response.statusCode {
        case 200..<300: break
        case 401,403: throw GameError.message("access")
        case 429: throw GameError.message("rate")
        default: throw GameError.message("source")
        }
        let fmt=DateFormatter();fmt.locale=Locale(identifier:"en_US_POSIX");fmt.timeZone=TimeZone(secondsFromGMT:0);fmt.dateFormat="EEE, dd MMM yyyy HH:mm:ss zzz"
        let clock=response.value(forHTTPHeaderField:"Date").flatMap(fmt.date(from:))
        let age=Double(response.value(forHTTPHeaderField:"Age") ?? "0") ?? 1e9
        return Response(data:data,date:age>=0 && age<=3 ? clock?.addingTimeInterval(age):nil)
    }
    static let publicRoot=URL(string:"https://florentfougeres.github.io/OpenFootballBase/data/")!
    // A fresh HEAD on the existing public host transfers no football data. MediaWiki
    // can also attest UTC by echoing an unpredictable nonce with its current timestamp.
    static func trustedTime() async throws -> Date {
        var headersURL=URLComponents(string:"https://raw.githubusercontent.com/openfootball/football.json/master/README.md")!
        headersURL.queryItems=[URLQueryItem(name:"clock",value:UUID().uuidString)]
        if let response=try? await fetch(headersURL.url!,head:true),let date=response.date{return date}
        for host in ["it.wikipedia.org", "en.wikipedia.org"] {
            let nonce = UUID().uuidString
            var url = URLComponents(string: "https://" + host + "/w/api.php")!
            url.queryItems = ["action":"query", "format":"json", "curtimestamp":"1", "requestid":nonce]
                .map { URLQueryItem(name:$0.key, value:$0.value) }
            if let reply = try? await fetch(url.url!).json(), reply["requestid"] as? String == nonce,
               let value = reply["curtimestamp"] as? String, let date = ISO8601DateFormatter().date(from:value) {
                return date
            }
        }
        throw GameError.message("clock")
    }
    static func fixtures() async throws -> Payload {
        try await fetch(URL(string:"https://raw.githubusercontent.com/openfootball/football.json/master/2026-27/it.1.json")!).json()
    }
    static func calendar() async throws -> (Payload,Date?) {
        try await wikipediaSeason(language:"it",title:"Serie A 2026-2027")
    }
    static func assistLeaders() async throws -> Payload {
        let page=try await wikipediaSeason(language:"hu",title:"2026–2027-es olasz labdarúgó-bajnokság (első osztály)")
        return page.0
    }
    static func bookings(_ titles: [String]) async throws -> Payload {
        let page = try await wikipediaSeason(language:"en",title:titles.joined(separator:"|"))
        return page.0
    }
    static func clubMatchReports(_ titles:[String]) async throws -> Payload {
        let names=Set(titles.filter { $0.hasSuffix(" 2026-2027") && !$0.contains("|") })
        guard !names.isEmpty,names.count<=20 else { throw GameError.message("source") }
        return try await wikipediaSeason(language:"it",title:names.sorted().joined(separator:"|")).0
    }
    /// Wikidata items of it.wikipedia articles (players the club season pages list but the
    /// open squad file misses), by the article title as linked, redirects followed.
    static func wikiItems(_ titles:[String]) async throws -> [String:String] {
        var out:[String:String]=[:]
        let wanted=Array(Set(titles.filter{!$0.isEmpty && !$0.contains("|")})).sorted()
        for start in stride(from:0,to:wanted.count,by:50) {
            let group=Array(wanted[start..<min(start+50,wanted.count)])
            var c=URLComponents(string:"https://it.wikipedia.org/w/api.php")!
            c.queryItems=["action":"query","titles":group.joined(separator:"|"),"prop":"pageprops","ppprop":"wikibase_item",
                          "redirects":"1","formatversion":"2","format":"json"].map{URLQueryItem(name:$0.key,value:$0.value)}
            let value=try await fetch(c.url!).json()
            guard let query=value["query"] as? Payload else{continue}
            var target:[String:String]=[:]
            for key in ["normalized","redirects"] {
                for hop in query[key] as? [Payload] ?? [] {if let from=hop["from"] as? String,let to=hop["to"] as? String{target[from]=to}}
            }
            var items:[String:String]=[:]
            for page in query["pages"] as? [Payload] ?? [] {
                if let title=page["title"] as? String,let props=page["pageprops"] as? Payload,let item=props["wikibase_item"] as? String,
                   item.range(of:#"^Q[1-9][0-9]*$"#,options:.regularExpression) != nil {items[title]=item}
            }
            for title in group {
                var name=title,hops=0
                while let next=target[name],hops<3 {name=next;hops+=1}
                if let item=items[name]{out[title]=item}
            }
        }
        return out
    }
    private static func wikipediaSeason(language:String,title:String) async throws -> (Payload,Date?) {
        var c=URLComponents(string:"https://"+language+".wikipedia.org/w/api.php")!
        let params=["action":"query","titles":title,"prop":"revisions","rvprop":"content|ids|timestamp","rvslots":"main","formatversion":"2","format":"json"]
        c.queryItems=params.map{URLQueryItem(name:$0.key,value:$0.value)}
        let response=try await fetch(c.url!)
        return (try response.json(),response.date)
    }
    static func manifest() async throws -> (String,String,URL) {
        let data=try await fetch(publicRoot.appendingPathComponent("manifest.json")).json()
        guard let seasons=data["seasons"] as? Payload,let season=seasons["2026/27"] as? Payload,let files=season["files"] as? Payload,let squad=files["squad"] as? Payload,
              let hash=squad["sha256"] as? String,hash.range(of:#"^[0-9a-f]{64}$"#,options:.regularExpression) != nil,
              let path=squad["path"] as? String,path.range(of:#"^squad/2026-27\.[0-9a-f]+\.parquet$"#,options:.regularExpression) != nil,
              let date=data["generated_at"] as? String else{throw GameError.message("roster")}
        return (hash,date,publicRoot.appendingPathComponent(path))
    }
    /// Trained match decision policies are published with the app's source
    /// (Tools/publish-policy.mjs). Only parameters are downloaded, never code.
    static let policyRoot=URL(string:"https://raw.githubusercontent.com/xiaonan33309-bot/serie-a-offline-season-sim/main/")!
    static func policyManifest() async throws -> ModelManifest {
        let data=try await fetch(policyRoot.appendingPathComponent("Models/manifest.json")).json()
        guard data["format"] as? Int==1 else{throw GameError.message("policy")}
        func entry(_ item:Payload?,_ pattern:String)->ModelManifest.Entry? {
            guard let item,let version=item["version"] as? Int,version>0,
                  let hash=item["sha256"] as? String,hash.range(of:#"^[0-9a-f]{64}$"#,options:.regularExpression) != nil,
                  let path=item["path"] as? String,path.range(of:pattern,options:.regularExpression) != nil else{return nil}
            return .init(version:version,sha256:hash,url:policyRoot.appendingPathComponent(path))
        }
        return ModelManifest(policy:entry(data,#"^Models/policy-[0-9]+\.json$"#),
                             players:entry(data["players"] as? Payload,#"^Models/player-ratings\.json$"#),
                             availability:entry(data["availability"] as? Payload,#"^Models/availability\.json$"#),
                             matchRatings:entry(data["matchRatings"] as? Payload,#"^Models/match-ratings\.json$"#))
    }
    static func labels(_ ids: [String]) async throws -> Payload {
        var out: Payload=[:]
        for start in stride(from:0,to:ids.count,by:45) {
            var url=URLComponents(string:"https://www.wikidata.org/w/api.php")!
            let group=Array(ids[start..<min(start+45,ids.count)])
            url.queryItems=["action":"wbgetentities","format":"json","props":"labels","languages":"zh-hans|zh-cn|zh-hant|zh-tw|zh-hk|zh|en|ja","ids":group.joined(separator:"|")].map{URLQueryItem(name:$0,value:$1)}
            let value=try await fetch(url.url!).json()
            if let entities=value["entities"] as? Payload {out.merge(entities){_,v in v}}
        }
        return out
    }
    typealias Biographies = (countries:[String:CountryEvidence],birthDates:[String:String],positions:[String:[String]])
    static func playerBiographies(_ ids: [String]) async -> Biographies {
        let valid = ids.filter { $0.range(of: #"^Q[1-9][0-9]*$"#, options: .regularExpression) != nil }
        var records: [String: CountryEvidence] = [:]
        var birthDates:[String:String]=[:]
        var positions:[String:[String]]=[:]
        for index in stride(from: 0, to: valid.count, by: 75) {
            let batch = valid[index..<min(index + 75, valid.count)]
            let values = batch.map { "wd:" + $0 }.joined(separator: " ")
            let query = """
            SELECT DISTINCT ?person ?kind ?country ?iso ?en ?zh ?ja ?dob ?position WHERE {
              VALUES ?person { \(values) }
              { VALUES (?kind ?property ?value) {
                ("citizenship" p:P27 ps:P27) ("sport" p:P1532 ps:P1532)
              }
              ?person ?property ?claim . ?claim ?value ?country ; wikibase:rank ?rank .
              FILTER(isIRI(?country) && ?rank != wikibase:DeprecatedRank)
              FILTER NOT EXISTS { ?claim pq:P582 ?end . FILTER(?end <= NOW()) }
              FILTER NOT EXISTS { ?claim pq:P580 ?start . FILTER(?start > NOW()) }
              OPTIONAL { ?country wdt:P297 ?iso }
              OPTIONAL { ?country rdfs:label ?en . FILTER(LANG(?en)="en") }
              OPTIONAL { ?country rdfs:label ?zh . FILTER(LANG(?zh)="zh-hans") }
              OPTIONAL { ?country rdfs:label ?ja . FILTER(LANG(?ja)="ja") }
              } UNION {
                ?person p:P569 ?birth .
                ?birth a wikibase:BestRank ; psv:P569 ?date .
                ?date wikibase:timePrecision 11 ; wikibase:timeCalendarModel wd:Q1985727 ; wikibase:timeValue ?dob .
                BIND("birth" AS ?kind)
              } UNION {
                ?person p:P413 ?pc . ?pc a wikibase:BestRank ; ps:P413 ?position .
                FILTER(isIRI(?position))
                FILTER NOT EXISTS { ?pc pq:P582 ?end . FILTER(?end <= NOW()) }
                FILTER NOT EXISTS { ?pc pq:P580 ?start . FILTER(?start > NOW()) }
                BIND("position" AS ?kind)
              }
            }
            ORDER BY ?person ?kind ?country
            """
            var url = URLComponents(string: "https://query.wikidata.org/sparql")!
            url.queryItems = [URLQueryItem(name: "query", value: query), URLQueryItem(name: "format", value: "json")]
            guard let data = try? await fetch(url.url!).json(),
                  let results = data["results"] as? Payload,
                  let rows = results["bindings"] as? [[String: [String: String]]] else { break }
            // A successful query with no current statement clears the old source value.
            // A failed batch leaves every previously downloaded value in that batch intact.
            for id in batch { records[id] = CountryEvidence() }
            var candidates:[String:Set<String>]=[:]
            for row in rows {
                guard let id = row["person"]?["value"]?.split(separator: "/").last.map(String.init),
                      batch.contains(id) else{continue}
                if row["kind"]?["value"]=="birth" {
                    if let raw=row["dob"]?["value"],let day=raw.split(separator:"T").first,
                       day.range(of:#"^\d{4}-\d{2}-\d{2}$"#,options:.regularExpression) != nil {
                        candidates[id,default:[]].insert(String(day))
                    }
                    continue
                }
                if row["kind"]?["value"]=="position" {
                    if let position=row["position"]?["value"]?.split(separator:"/").last {
                        positions[id,default:[]].append(String(position))
                    }
                    continue
                }
                guard let qid = row["country"]?["value"]?.split(separator: "/").last.map(String.init),
                      let name = row["en"]?["value"] else { continue }
                let iso = row["iso"]?["value"]
                let country = PlayerCountry(iso2: iso?.count == 2 ? iso : nil, name: name, qid: qid,
                                            zh: row["zh"]?["value"], ja: row["ja"]?["value"])
                if row["kind"]?["value"] == "citizenship" {
                    if records[id]?.citizenships.contains(where: { $0.qid == qid }) == false {
                        records[id]?.citizenships.append(country)
                    }
                } else if row["kind"]?["value"] == "sport",
                          records[id]?.sportCountries.contains(where: { $0.qid == qid }) == false {
                    records[id]?.sportCountries.append(country)
                }
            }
            for (id,days) in candidates where days.count==1 {birthDates[id]=days.first}
        }
        return (records,birthDates,positions)
    }
}
struct FootballSource {
    let token: String
    func page(_ path: String,include: String?=nil,filters: String?=nil,page: Int=1) async throws -> (Payload,Date?) {
        var c=URLComponents(string:"https://api.sportmonks.com/v3/football/"+path)!
        var items=[URLQueryItem(name:"timezone",value:"UTC")]
        if page>1 {items.append(URLQueryItem(name:"page",value:String(page)))}
        if let include {items.append(URLQueryItem(name:"include",value:include))}
        if let filters {items.append(URLQueryItem(name:"filters",value:filters))}
        c.queryItems=items
        let response=try await HTTP.fetch(c.url!,token:token)
        return (try response.json(),response.date)
    }
    func list(_ path: String,include: String?=nil,filters: String?=nil) async throws -> [Payload] {
        var items:[Payload]=[],number=1
        while number<=160 {
            let (doc,_)=try await page(path,include:include,filters:filters,page:number)
            guard let data=doc["data"] as? [Payload] else {throw GameError.message("coverage")}
            items+=data
            guard (doc["pagination"] as? Payload)?["has_more"] as? Bool==true else{return items}
            number+=1
        }
        throw GameError.message("coverage")
    }
    func item(_ path: String,include: String?=nil,filters: String?=nil) async throws -> (Payload,Date?) {
        let (doc,date)=try await page(path,include:include,filters:filters)
        guard let data=doc["data"] as? Payload else {throw GameError.message("coverage")}
        return (data,date)
    }
    func season() async throws -> (Int,Date?) {
        let (doc,clock)=try await item("leagues/384",include:"seasons")
        let seasons=doc["seasons"] as? [Payload] ?? []
        guard let current=seasons.first(where: { item in
            let name=item["name"] as? String ?? ""
            return ["2026/2027","2026/27","2026-2027","2026-27"].contains(name)
        }),let id=current["id"] as? Int else {throw GameError.message("season")}
        return (id,clock)
    }
    func registered(_ club: Int,season: Int) async throws -> [Payload] {
        let path="squads/seasons/\(season)/teams/\(club)"
        // On this endpoint the first include is player and two further nested levels are permitted.
        // Use documented statistic type IDs to avoid a deeper type relation.
        let filter="playerStatisticSeasons:\(season)"
        var rows: [Payload]
        do { rows=try await list(path,include:"player.statistics.details;player.nationality",filters:filter) }
        catch {
            if error.localizedDescription=="rate" {throw error}
            // Some subscriptions or endpoints omit nationality. Keep core player statistics available.
            do {rows=try await list(path,include:"player.statistics.details",filters:filter)}
            catch {if ["rate","access"].contains(error.localizedDescription){throw error};rows=try await list(path,include:"player")}
        }
        for n in rows.indices {
            guard var player=rows[n]["player"] as? Payload,let id=rows[n]["player_id"] as? Int else {throw GameError.message("coverage")}
            let sets=player["statistics"] as? [Payload]
            if sets==nil || sets?.contains(where:{($0["season_id"] as? Int)==season && $0["details"] as? [Payload]==nil})==true {
                let path="players/\(id)"
                let data:Payload
                do {data=try await item(path,include:"statistics.details;nationality",filters:filter).0}
                catch {
                    if error.localizedDescription=="rate" {throw error}
                    data=try await item(path,include:"statistics.details",filters:filter).0
                }
                guard let statistics=data["statistics"] as? [Payload] else{throw GameError.message("coverage")}
                player["statistics"]=statistics
                if let birth=data["date_of_birth"] {player["date_of_birth"]=birth}
                if let nationality=data["nationality"] {player["nationality"]=nationality}
                rows[n]["player"]=player
            }
        }
        return rows
    }
    func absences(_ club: Int) async throws -> [Payload] {
        let (team,_)=try await item("teams/\(club)",include:"sidelined.type")
        guard let values=team["sidelined"] as? [Payload] else{throw GameError.message("coverage")}
        return values.filter{($0["completed"] as? Bool) != true}
    }
    func recentClubFixtures(_ team: Int, before cutoff: Double) async throws -> [Payload] {
        func utcDay(_ date: Date)->String {String(date.ISO8601Format().prefix(10))}
        let end=Date(timeIntervalSince1970:cutoff)
        let start=end.addingTimeInterval(-14*86400)
        let range="\(utcDay(start))/\(utcDay(end))/\(team)"
        return try await list("fixtures/between/"+range,include:"state;participants;lineups.details",filters:"lineupdetailTypes:119")
    }
    func fixture(_ id: Int,report: Bool=false) async throws -> (Payload,Date?) {
        let includes=report ? "participants;state;scores;lineups.details.type;events" : "participants;state;scores;sidelined.sideline;sidelined.type;metadata;formations;lineups"
        return try await item("fixtures/\(id)",include:includes)
    }
}

