import SwiftUI
import CryptoKit
import Darwin
import BackgroundTasks
import Network
import UIKit

enum MatchClock {
    private static let secondsPerTick:Double={
        var base=mach_timebase_info_data_t()
        mach_timebase_info(&base)
        return Double(base.numer)/Double(base.denom)/1_000_000_000
    }()
    // Includes device sleep so a locked phone keeps the same match clock.
    static var continuous:Double{Double(mach_continuous_time())*secondsPerTick}
}

@MainActor
final class MatchDisplay: ObservableObject {
    @Published fileprivate(set) var game:LiveGame?
#if DEBUG
    init() {}
    convenience init(capturing frame: LiveGame) {
        self.init()
        game = frame
    }
#endif
}
struct ScoringLeader:Named,Identifiable,Codable {
    let id,en:String
    let zh,ja:String?
    var count:Int
}
struct PublicLeaderboard:Codable {
    let through:String
    let revision:Int
    let rows:[ScoringLeader]
}

@MainActor
final class LeagueStore: ObservableObject {
    @Published var book: Season? { didSet { bookUnsaved=true;clearProjection();tableCache.removeAll();leaderCache.removeAll();seasonSquadCache.removeAll();openSquads.removeAll();lookup=nil;applyPlayerRatings() } }
    /// Positions of clubs, fixtures and players by id, rebuilt after the season changes.
    /// Views look these up for every row, so a linear search each time adds up.
    private struct Lookup { let clubs,fixtures,players:[String:Int] }
    private var lookup:Lookup?
    private var index:Lookup {
        if let lookup {return lookup}
        func positions<T>(_ items:[T],_ id:(T)->String)->[String:Int] {
            var map=[String:Int](minimumCapacity:items.count)
            for (i,item) in items.enumerated() where map[id(item)]==nil {map[id(item)]=i}
            return map
        }
        let built=Lookup(clubs:positions(book?.clubs ?? [],\.id),fixtures:positions(book?.fixtures ?? [],\.id),players:positions(book?.players ?? [],\.id))
        lookup=built
        return built
    }
    @Published var clubID = UserDefaults.standard.string(forKey:"club") ?? ""
    @Published var language = Language.preference(stored:UserDefaults.standard.string(forKey:"language"))
    /// Match speed for new simulations, and the last speed chosen in a match.
    @Published var matchSpeed = { let v=UserDefaults.standard.integer(forKey:"matchSpeed"); return LeagueStore.matchSpeeds.contains(v) ? v:4 }()
    static let matchSpeeds=[1,2,4,8,16]
    @Published var saved: [SavedMatch]=[] { didSet { clearProjection();tableCache[true]=nil;leaderCache.removeAll() } }
    private var tableCache:[Bool:[Standing]]=[:]
    private var abandonedIDs=Set<String>()
    private(set) var matches: [MatchDraft]=[] {
        willSet {
            if matches.count != newValue.count || zip(matches,newValue).contains(where:{a,b in
                a.id != b.id || a.kickoff != b.kickoff || a.pausedAt != b.pausedAt
            }) {objectWillChange.send()}
        }
    }
    let display=MatchDisplay()
    private var displayRevision=""
    private(set) var live:LiveGame? {
        get {display.game}
        set {
            if display.game?.fixture != newValue?.fixture {objectWillChange.send();displayRevision=""}
            display.game=newValue
        }
    }
    @Published var official: [Standing]=[]
    /// Dynamic team ratings and a forecast for every fixture, rebuilt whenever results change.
    @Published private(set) var outlook: SeasonOutlook? { didSet { clearProjection() } }
    /// What the current outlook was worked out from; the same input is not worked out again.
    private var outlookInput:[String]?
    /// Whether the season changed since it was last written to the database.
    private var bookUnsaved=true
    /// The projected table and the key of the season odds, kept until the season, a result or the
    /// forecast changes: the club pages read them on every redraw (ClubHub.swift).
    var projectionCache:[ProjectedRow]?
    var oddsKeyCache:[String:Int]=[:]
    private func clearProjection() {projectionCache=nil;oddsKeyCache.removeAll()}
    /// True while the automatic update that runs when the app opens is in progress.
    @Published private(set) var autoUpdating=false
    /// The data sync shown when the app opens: share done and the current step.
    /// Nil when no sync is on screen (none running, finished or cancelled).
    @Published private(set) var openSync:OpenSyncProgress?
    private var openSyncTask:Task<Void,Never>?
    /// The day (local calendar) the sync shown on open last finished or was cancelled.
    /// Opening the app syncs at most once a day (TestFlight feedback 2026-12-17: it synced
    /// again right after a sync); pull to refresh and Settings still update at any time.
    private var lastOpenSync: Date?
    @Published private(set) var lastAutoUpdate: Date?
    private var autoUpdateStarted: Double = -.infinity
    private var lastFullUpdate: Date?
    /// Sync policy, not a user setting: the first open of each day refreshes scores, kickoff
    /// times, squads and player data (user rules 2026-12-13 and 2026-12-17; the cover has a
    /// cancel button). Background refreshes in between follow quickUpdateInterval.
    static let quickUpdateInterval: Double = 600
    /// Fewest players an open squad file may list for a club before its current squad is kept.
    static let minimumOpenSquad = 18
    static let fullUpdateInterval: Double = 86_400
    @Published var syncing=false
    @Published private(set) var localPlayerID: String?
    @Published var opening=false
    @Published private(set) var draftRevision=0
    private var boardCache:[String:[BoardSlot]]=[:]
    @Published var notice="" {didSet{if notice.isEmpty {noticeFixture=nil}}}
    /// The fixture whose start or resume raised the notice, so its button can retry it or
    /// open that fixture's lineup.
    @Published var noticeFixture:String?
    @Published var sourceState="seed"
    @Published var lastSync: Date?
    @Published private(set) var lastUpdateChannel: DataUpdateChannel?
    @Published var hasProvider=Credential.read() != nil
    @Published var reportVersion=0 {
        didSet {leaderCache.removeAll();lastReport=nil;lastHistory=nil;ratedReport=nil;ratedHistory=nil}
    }
    private var leaderCache:[String:[ScoringLeader]]=[:]
    private var bundledLeaders:[String:PublicLeaderboard]=[:]
    private var lastReport:(sim:Bool,id:String,rows:[ReportPlayer])?
    private var lastHistory:(sim:Bool,id:String,rows:[String:ReportPlayer])?
    private var ratedReport:(id:String,ratings:[String:Double])?
    private var ratedHistory:(id:String,ratings:[String:Double])?
    private var db: Database?
    private let databaseURL: URL?
    private var vm: Runtime?
    private var resident=Set<String>()
    private var lastSave: [String:Double]=[:]
    private let matchSources: MatchStartSources
    private var startingIDs=Set<String>()
    private struct OpenRoster: Codable {
        let hash, date: String
        let players: [Player]
    }
    private var bundledRoster: OpenRoster?
    /// The roster in the database, read once.
    private var storedRoster: OpenRoster?
    private var anchors: (utc:Double,uptime:Double)?
    private var visibleID: String?
    static let refreshID="studio.touchline.seriea.match-settlement"
    private let pathQueue=DispatchQueue(label:"touchline.network")
    private var pathMonitor: NWPathMonitor?
    private var online: Bool?
    private var pathVersion=0
    private var connectionEpoch=0
    private var foreground=false
    private var forecastTask:Task<Void,Never>?
    private var forecastEnds:[String:Double]=[:]
    private var preferredClock: Double { anchors.map{$0.utc+MatchClock.continuous-$0.uptime} ?? Date().timeIntervalSince1970 }
    var now: Double { preferredClock }
    /// Automatic updates on open default to on for the app's own database. Test stores
    /// with a temporary database opt in explicitly.
    private let automaticUpdates: Bool
    init(databaseURL:URL?=nil,matchSources:MatchStartSources=MatchStartSources(),automaticUpdates:Bool?=nil) {
        self.databaseURL=databaseURL;self.matchSources=matchSources
        self.automaticUpdates=automaticUpdates ?? (databaseURL==nil)
    }
#if DEBUG
    func activateForMatchTest() {boot();foreground=true;online=true}
#endif
    private var clockAsked = -Double.infinity
    private func ensureMatchClock() async throws {
        // A server that did not answer is not asked again for ten minutes: each try can take many seconds,
        // and the phone's own clock does as well.
        guard anchors==nil,MatchClock.continuous-clockAsked>600 else{return}
        clockAsked=MatchClock.continuous
        let date=try await matchSources.clock()
        try synchronizeClock(date)
    }
    private func synchronizeClock(_ date:Date)throws {
        let up=MatchClock.continuous
        anchors=(date.timeIntervalSince1970,up)
        try db?.set("clock",[date.timeIntervalSince1970,up,Date().timeIntervalSince1970-up])
    }
    func tr(_ zh: String,_ en: String,_ ja: String)->String{language.text(zh,en,ja)}
    func choose(_ id: String){clubID=id;UserDefaults.standard.set(id,forKey:"club")}
    func language(_ v: Language){language=v;UserDefaults.standard.set(v.rawValue,forKey:"language")}
    // The saved value stays .system across changes to the phone's language.
    // Invalidate dependent views without overwriting the user's preference.
    func refreshSystemLanguage() {
        if language == .system { objectWillChange.send() }
    }
    func club(_ id: String)->Club?{index.clubs[id].map{book!.clubs[$0]}}
    func fixture(_ id: String)->Fixture?{index.fixtures[id].map{book!.fixtures[$0]}}
    func player(_ id: String)->Player?{index.players[id].map{book!.players[$0]}}
    func profile(_ player:Player)->PlayerProfile? {
        if let saved=player.profile,saved.personality != nil,saved.traits != nil {return saved}
        return try? vm?.call("Engine","playerProfile",[try player.object()],as:PlayerProfile.self)
    }
    func fitness(_ player:Player)->FitnessProfile? {
        try? vm?.call("Engine","fitnessProfile",[try player.object(),now],as:FitnessProfile.self)
    }
    func lineupReadiness(_ inputs:[LineupFitnessInput],at reference:Double,observedAt:Double)->[String:LineupReadiness] {
        (try? vm?.call("Device","lineupReadiness",[try inputs.object(),reference,observedAt],as:[String:LineupReadiness].self)) ?? [:]
    }
    func boot(systemWake: Bool=false) {
        guard book==nil else{return}
        do {
            // The big files are read on other cores while the engine loads here.
            let bundledSeason=Ahead{try JSONDecoder().decode(Season.self,from:Data(Runtime.resource("season","json").utf8))}
            let bundledRatings=Ahead{try JSONDecoder().decode(PlayerRatingsFile.self,from:Data(Runtime.resource("player-ratings","json").utf8))}
            let disk=try Database(url:databaseURL);db=disk
            let policy=(try? disk.get(Self.policyKey,as:String.self)).flatMap{$0},past=Self.pastPolicies(disk)
            let storedSeason=Ahead{try disk.get("season-v1",as:Season.self)}
            let ratingsKey=Self.ratingsKey
            let storedRatings=Ahead{try disk.get(ratingsKey,as:String.self).map{try JSONDecoder().decode(PlayerRatingsFile.self,from:Data($0.utf8))}}
            vm=try Runtime(policy:policy,past:past)
            playerRatings=[try? bundledRatings.value(),(try? storedRatings.value()).flatMap{$0}].compactMap{$0}.max{$0.version<$1.version}
            loadAvailability(disk);loadMatchRatings(disk)
            var current:Season
            let decoder=JSONDecoder()
            let bundled=try bundledSeason.value()
            bundledLeaders=bundled.leaderboards ?? [:]
            var enriched=false
            if let stored=try storedSeason.value() {
                current=stored
                if stored.season==bundled.season {
                    for (id, report) in bundled.publicBookings ?? [:] where (current.publicBookings?[id]?.revision ?? 0) < report.revision {
                        if current.publicBookings == nil { current.publicBookings = [:] }
                        current.publicBookings?[id] = report
                        enriched = true
                    }
                    for (id,report) in bundled.publicReports ?? [:] where (current.publicReports?[id]?.revision ?? 0)<report.revision {
                        if current.publicReports==nil { current.publicReports=[:] }
                        current.publicReports?[id]=report;enriched=true
                    }
                    for (stat,board) in bundledLeaders where (current.leaderboards?[stat]?.revision ?? 0)<board.revision {
                        if current.leaderboards==nil{current.leaderboards=[:]}
                        current.leaderboards?[stat]=board;enriched=true
                    }
                    if stored.leaderboards==nil {
                        let finals=Dictionary(uniqueKeysWithValues:bundled.fixtures.filter{$0.status=="final" && $0.score?.count==2}.map{($0.id,$0)})
                        for i in current.fixtures.indices where current.fixtures[i].status != "final" {
                            guard let final=finals[current.fixtures[i].id] else{continue}
                            current.fixtures[i].status="final";current.fixtures[i].score=final.score
                            current.fixtures[i].day=final.day
                            current.fixtures[i].kickoff=final.kickoff ?? current.fixtures[i].kickoff
                            enriched=true
                        }
                    }
                }
            } else {
                var seed=bundled
                let dates=try decoder.decode([String:String].self,from:Data(Runtime.resource("player-birthdates","json").utf8))
                for i in seed.players.indices {
                    guard let qid=seed.players[i].qid,let day=dates[qid] else {continue}
                    seed.players[i].wikidataBirthDate=day
                    seed.players[i].birthDate=seed.players[i].providerBirthDate ?? day
                }
                current=seed
            }
            if let positions=PositionCatalog.bundled {
                for i in current.players.indices where current.players[i].positionEvidence==nil {
                    guard let id=current.players[i].qid,let listed=positions.byPlayer[id] else{continue}
                    current.players[i].positionEvidence=positions.evidence(listed)
                    enriched=true
                }
            }
            if current.players.contains(where:{!$0.stats.isEmpty && $0.profile?.traits==nil}),let vm {
                current.players=try vm.call("Engine","applyTraitReferences",[try current.players.object()])
                enriched=true
            }
            if enriched {try disk.set("season-v1",current)}
            official=try disk.get("table") ?? [];saved=try disk.saved();matches=try disk.drafts()
            abandonedIDs=try disk.abandonedIDs()
            lastSync=try disk.get("last-sync");sourceState=try disk.get("source-status") ?? "seed"
            if let channel:String=try disk.get("last-update-channel"){lastUpdateChannel=DataUpdateChannel(rawValue:channel)}
            let clock: [Double]?=try disk.get("clock")
            if let c=clock,c.count==3,abs((Date().timeIntervalSince1970-MatchClock.continuous)-c[2])<3 {anchors=(c[0],c[1])}
            book=current
            lastAutoUpdate=try disk.get("auto-update")
            lastFullUpdate=try? disk.get("full-update")
            lastOpenSync=try? disk.get("open-sync")
            recomputeOutlook()
            // A foreground cold launch cannot distinguish a force-quit from an OS termination.
            // A wake explicitly delivered by iOS can continue a background match on this boot.
            if !systemWake || anchors==nil {
                // A match left running in the background keeps going: it catches up to now.
                for match in matches where match.pausedAt==nil {
                    if Self.isAutoManaged(try disk.state(match.id)) {continue}
                    try interrupt(match,at:match.savedAt)
                }
            }
        } catch {book=nil;notice=error.localizedDescription}
    }
    func becameActive() {
        foreground=true
        refreshSystemLanguage()
        forecastTask?.cancel();forecastTask=nil
        boot()
        refreshLocalIdentity()
        monitorNetwork()
        Task{await sendSharedSimulations()}
        packOldResults()
    }
    /// Results stored as text by earlier versions are compressed one by one on a connection of their own.
    private func packOldResults() {
        guard db != nil,packing==nil else{return}
        let url=databaseURL
        packing=Task.detached(priority:.background){
            guard let disk=try? Database(url:url) else{return}
            while (try? disk.packOne())==true {try? await Task.sleep(for:.milliseconds(100))}
        }
    }
    private var packing:Task<Void,Never>?
    func refreshLocalIdentity() {
        guard localPlayerID == nil, let db, UIApplication.shared.isProtectedDataAvailable else { return }
        do {
            let identifier = try LocalPlayerIdentity.loadOrCreate { UIDevice.current.identifierForVendor }
            try db.associateLocalOwner(identifier)
            localPlayerID = identifier
        } catch {
            // The keychain or SQLite can be temporarily inaccessible. Leave
            // the previous database untouched and retry on unlock/foreground.
        }
    }
    func enteredBackground() {
        foreground=false
        connectionEpoch+=1
        guard book != nil else{return}
        catchUp(force:true)
        scheduleSettlement()
    }
    private func monitorNetwork() {
        pathMonitor?.cancel()
        online=nil
        pathVersion+=1
        let version=pathVersion
        let monitor=NWPathMonitor()
        pathMonitor=monitor
        monitor.pathUpdateHandler={ [weak self] path in
            let connected=path.status == .satisfied
            let observed=MatchClock.continuous
            Task { @MainActor [weak self] in
                guard let self,version==self.pathVersion else{return}
                self.pathChanged(connected,observed:observed)
            }
        }
        monitor.start(queue:pathQueue)
    }
    func pathChanged(_ connected:Bool,observed:Double) {
        let previous=online
        online=connected
        // Simulations run offline. Losing the network only ends this connection epoch;
        // coming back online refreshes public data in the background.
        if !connected {connectionEpoch+=1}
        if connected && previous != true {startOpenSync()}
        catchUp()
    }
    func settleInBackground() async {
        boot(systemWake:true)
        if !foreground || pathMonitor==nil {monitorNetwork()}
        for _ in 0..<30 where online==nil {
            do {try await Task.sleep(for:.milliseconds(100))}catch{return}
        }
        guard !Task.isCancelled else{return}
        catchUp(force:true)
        if !foreground {
            scheduleSettlement()
            if let forecastTask {
                await withTaskCancellationHandler(operation:{await forecastTask.value},onCancel:{forecastTask.cancel()})
            }
        }
    }
    private func scheduleSettlement() {
        forecastTask?.cancel();forecastTask=nil
        guard let db else{return}
        let running=matches.filter{$0.pausedAt==nil}
        if running.isEmpty {
            BGTaskScheduler.shared.cancel(taskRequestWithIdentifier:Self.refreshID)
            return
        }
        // Register before iOS can suspend this process. A projected deadline only schedules a wake.
        // Full-time scores are always recalculated and verified against the real clock on that wake.
        let now=self.now
        let tentative=running.map{forecastEnds[$0.id] ?? max(now+60,$0.start+6300)}.min()!
        requestSettlement(at:tentative)
        do {
            var pending:[String:String]=[:]
            for match in running where forecastEnds[match.id]==nil {
                guard let raw=try db.state(match.id) else{throw GameError.message("missing")}
                pending[match.id]=raw
            }
            guard !pending.isEmpty else{return}
            let snapshots=pending,policies=[(try? db.get(Self.policyKey,as:String.self)).flatMap{$0}].compactMap{$0}+Self.pastPolicies(db)
            forecastTask=Task { [weak self] in
                guard !Task.isCancelled else{return}
                let work=Task.detached(priority:.utility){try Runtime.forecast(snapshots,policies:policies)}
                do {
                    let result=try await withTaskCancellationHandler(operation:{try await work.value},onCancel:{work.cancel()})
                    guard let self,!Task.isCancelled,!self.foreground else{return}
                    for match in self.matches where match.pausedAt==nil {
                        if let end=result[match.id]{self.forecastEnds[match.id]=end}
                    }
                    let remaining=self.matches.filter{$0.pausedAt==nil}
                    if remaining.isEmpty {BGTaskScheduler.shared.cancel(taskRequestWithIdentifier:Self.refreshID)}
                    else if let end=remaining.compactMap({self.forecastEnds[$0.id]}).min(){self.requestSettlement(at:end)}
                }catch{
                    // The initial request remains registered if the system expires the worker.
                    if !Task.isCancelled {self?.notice=error.localizedDescription}
                }
            }
        }catch{notice=error.localizedDescription}
    }
    private func requestSettlement(at end:Double) {
        let request=BGAppRefreshTaskRequest(identifier:Self.refreshID)
        request.earliestBeginDate=Date(timeIntervalSinceNow:max(1,end-now))
        try? BGTaskScheduler.shared.submit(request)
    }
    func setToken(_ token: String) async {
        do {try Credential.write(token);hasProvider=Credential.read() != nil}catch{notice=error.localizedDescription}
    }
    func updateFixture(_ f: Fixture){if let i=book?.fixtures.firstIndex(where:{$0.id==f.id}){book?.fixtures[i]=f}}
    private func players(_ club: String,_ fresh: [Player]) {book?.players.removeAll{$0.club==club};book?.players.append(contentsOf:fresh)}
    private func cachedRoster(before cutoff:Double) throws -> OpenRoster {
        if storedRoster==nil {storedRoster=try db?.get("open-roster-v1")}
        if let stored=storedRoster,Self.rosterDate(stored.date,before:cutoff){return stored}
        if bundledRoster==nil {
            let seed=try JSONDecoder().decode(Season.self,from:Data(Runtime.resource("season","json").utf8))
            guard seed.season=="2026/27" else{throw GameError.message("season")}
            bundledRoster=OpenRoster(hash:seed.rosterHash,date:seed.rosterDate,players:seed.players)
        }
        guard let bundledRoster,Self.rosterDate(bundledRoster.date,before:cutoff) else{throw GameError.message("roster")}
        return bundledRoster
    }
    private static func rosterDate(_ text:String,before cutoff:Double)->Bool {
        let parser=ISO8601DateFormatter()
        var date=parser.date(from:text)
        if date==nil {parser.formatOptions.insert(.withFractionalSeconds);date=parser.date(from:text)}
        guard let date else{return false}
        return date.timeIntervalSince1970<=cutoff
    }
    private func fetchOpenRoster(before cutoff:Double) async throws -> OpenRoster {
        guard let vm,let current=book,current.season=="2026/27" else{throw GameError.message("season")}
        let (hash,date,url)=try await matchSources.manifest()
        guard Self.rosterDate(date,before:cutoff) else{throw GameError.message("roster")}
        let people:[Player]
        if let known=try? cachedRoster(before:cutoff),known.hash==hash {people=known.players}
        else {
            let binary=try await matchSources.download(url)
            guard SHA256.hash(data:binary).map({String(format:"%02x",$0)}).joined()==hash else{throw GameError.message("roster")}
            let rows=try await vm.roster(binary)
            people=try vm.call("Feeds","publicPlayers",[try current.clubs.object(),rows,Payload(),[] as [Payload]])
            guard Set(people.map(\.club))==Set(current.clubs.map(\.id)) else{throw GameError.message("roster")}
        }
        let snapshot=OpenRoster(hash:hash,date:date,players:people)
        try db?.set("open-roster-v1",snapshot)
        storedRoster=snapshot
        return snapshot
    }
    private func updateLabels(_ ids:[String]) async -> Bool {
        async let downloaded=try? matchSources.labels(ids)
        async let biographies=matchSources.biographies(ids)
        let (labels,evidence)=await (downloaded,biographies)
        guard let vm,var people=book?.players else{return false}
        if let labels,let updated:[Player]=try? vm.call("Feeds","localized",[try people.object(),labels]){people=updated}
        book?.players=Self.mergeBiographies(people,evidence)
        return labels != nil || !evidence.countries.isEmpty
    }
    /// The open squad file misses some registered players (it once dropped Akanji and Masini,
    /// who started most league games). The club season pages the app already reads list them
    /// in the squad template and the appearance table: add those players, look up their
    /// Wikidata items, and replace the ones added before (a player sold since drops out).
    private func supplementRoster(_ pages:Payload?) async {
        guard let vm,let pages,let current=book else{return}
        do {
            struct Row: Codable {let club,name,source,revision:String;let title,role:String?;let number,apps:Int?}
            let rows:[Row]=try vm.call("Feeds","wikiSquadRows",[try current.clubs.object(),try current.players.object(),pages])
            let titles=rows.compactMap(\.title)
            let items:[String:String]?=titles.isEmpty ? [:] : try? await matchSources.wikiItems(titles)
            guard let latest=book else{return}
            let people:[Player]=try vm.call("Feeds","wikiSquadPlayers",[try latest.clubs.object(),try latest.players.object(),try rows.object(),items as Any? ?? NSNull()])
            book?.players=people
        } catch {}
    }
    /// Player season statistics come from the same Wikipedia pages as the match
    /// reports. They are optional: without them the engine keeps its defaults,
    /// so a failure here does not mark the public sync failed.
    private func updatePublicPlayerStats(italian:Payload?,english:Payload?) {
        guard let vm,let current=book,let year=Int(current.season.prefix(4)),let italian else{return}
        do {
            struct Result: Decodable {let players:[String:PublicPlayerStats];let matched:Int}
            let result:Result=try vm.call("Feeds","publicPlayerStats",[try current.clubs.object(),try current.players.object(),
                italian,english as Any? ?? NSNull(),try (current.leaderboards ?? [:]).object(),year])
            guard result.matched>=150 else{return}
            book?.players=(book?.players ?? []).map{player in
                var updated=player
                updated.publicStats=result.players[player.id]
                return updated
            }
            book?.publicStatsUpdated=Date()
        } catch {}
    }
    private func recordUpdate(_ channel:DataUpdateChannel)throws {
        lastSync=Date();lastUpdateChannel=channel
        try db?.set("last-sync",lastSync);try db?.set("last-update-channel",channel.rawValue)
    }
    func refresh(channel:DataUpdateChannel) async {
        guard let vm,let db,let initial=book else{return}
        if channel == .cached {return}
        guard !syncing else{return}
        syncing=true;defer{syncing=false}
        let clubList=initial.clubs
        var publicOK=true,licensedOK=false
        var scoreFeed:Payload?,calendarFeed:Payload?,italianPages:Payload?
        if channel == .openfootball || channel == .openData {do {
            let raw=try await matchSources.fixtures()
            guard raw["name"] as? String=="Italian Serie A 2026/27" else{throw GameError.message("season")}
            scoreFeed=raw
        }catch{publicOK=false}}
        if channel == .calendar || channel == .openData {
            async let assistPage=try? matchSources.assistLeaders()
            do {
                let (raw,reference)=try await matchSources.calendar()
                if let reference{try synchronizeClock(reference)}
                calendarFeed=raw
            }catch{publicOK=false}
            for (stat,page) in [("goals",calendarFeed),("assists",await assistPage)] {
                do{
                    guard let page,let people=book?.players else{throw GameError.message("source")}
                    let board:PublicLeaderboard=try vm.call("Feeds","publicLeaders",[stat,try clubList.object(),try people.object(),page])
                    if board.revision>(book?.leaderboards?[stat]?.revision ?? 0) {
                        if book?.leaderboards==nil{book?.leaderboards=[:]}
                        book?.leaderboards?[stat]=board
                    }
                }catch{publicOK=false}
            }
        }
        syncStep(channel == .openData ? 0.35:0.5,"fixtures")
        if let current=book,scoreFeed != nil || calendarFeed != nil {
            do {book?.fixtures=try vm.call("Feeds","openSchedule",[try clubList.object(),try current.fixtures.object(),
                scoreFeed as Any? ?? NSNull(),calendarFeed as Any? ?? NSNull(),now])}catch{publicOK=false}
        }
        if channel == .openData {syncStep(0.45,"players")}
        if channel == .calendar || channel == .openData {
            let englishTitles: [String] = (try? vm.call("Feeds","bookingPages",[])) ?? []
            async let bookingPage = try? matchSources.bookings(englishTitles)
            var englishPages:Payload?
            do {
                guard let season=book else { throw GameError.message("season") }
                let titles=Array(Set(season.players.compactMap(\.source)))
                let pages=try await matchSources.clubMatchReports(titles)
                italianPages=pages
                await supplementRoster(pages)
                guard let latest=book else { throw GameError.message("season") }
                let reports:[String:PublicMatchReport]=try vm.call("Feeds","publicMatchReports",
                    [try clubList.object(),try latest.fixtures.object(),try latest.players.object(),pages])
                guard !reports.isEmpty else { throw GameError.message("source") }
                var merged=book?.publicReports ?? [:]
                for (id,report) in reports where (merged[id]?.revision ?? 0) < report.revision {
                    merged[id]=report
                }
                book?.publicReports=merged
            } catch { publicOK=false }
            do {
                guard let season = book, let page = await bookingPage else { throw GameError.message("source") }
                englishPages=page
                let reports: [String:PublicBookingReport] = try vm.call("Feeds","publicBookings",
                    [try clubList.object(),try season.players.object(),try season.fixtures.object(),page])
                guard !reports.isEmpty else { throw GameError.message("source") }
                var merged = season.publicBookings ?? [:]
                for (id, report) in reports {
                    if merged[id]?.article == report.article, (merged[id]?.revision ?? 0) >= report.revision { continue }
                    merged[id] = report
                }
                book?.publicBookings = merged
            } catch { publicOK=false }
            updatePublicPlayerStats(italian:italianPages,english:englishPages)
        }
        if channel == .openData {syncStep(0.65,"squads")}
        if channel == .roster || channel == .openData {do {
            let roster=try await fetchOpenRoster(before:now)
            if roster.hash != book?.rosterHash {
                let current=book?.players ?? []
                let old=try current.object(),raw=try roster.players.object()
                var fresh:[Player]=[]
                for club in clubList {
                    let team:[Player]=try vm.call("Feeds","openPlayers",[club.id,raw,old])
                    let previousTeam=current.filter{$0.club==club.id}
                    // A club the new file lists with too few players (a partial source) keeps its
                    // current squad, so its fixtures can still field eleven.
                    if team.count<Self.minimumOpenSquad && previousTeam.count>team.count {fresh+=previousTeam;continue}
                    let previous=Dictionary(previousTeam.map{($0.id,$0)},uniquingKeysWith:{a,_ in a})
                    fresh+=team.map{new in
                        guard var known=previous[new.id] else{return new}
                        known.source=new.source;known.revision=new.revision;known.number=new.number
                        return known
                    }
                }
                // Players added from the club pages stay until the next pages say otherwise.
                let listed=Set(fresh.map(\.id))
                book?.players=fresh+current.filter{$0.listedBy=="wikipedia" && !listed.contains($0.id)}
            }
            book?.rosterDate=roster.date;book?.rosterHash=roster.hash
            if italianPages != nil {await supplementRoster(italianPages)}
        }catch{publicOK=false}}
        if channel == .openData {syncStep(0.8,"names")}
        if channel == .wikidata || channel == .openData {
            let ids=Array(Set((book?.players ?? []).compactMap(\.qid))).sorted()
            let updated=await updateLabels(ids);publicOK=publicOK && updated
        }
        if channel == .sportmonks {
            publicOK=false
            guard let token=matchSources.token() else{sourceState="access";return}
            let src=FootballSource(token:token)
            do {
                let (season,reference)=try await src.season()
                if let reference{try synchronizeClock(reference)}
                let schedule=try await src.list("schedules/seasons/\(season)")
                let revisions=Self.revisions(schedule)
                let mapped:[Fixture]=try vm.call("Feeds","schedule",[try clubList.object(),try (book?.fixtures ?? []).object(),schedule,now])
                guard mapped.contains(where:{$0.providerID != nil}) else {throw GameError.message("season")}
                book?.fixtures=mapped
                let standings=try await src.list("standings/seasons/\(season)",include:"participant;details.type;form")
                let standingsRows:[Standing]=try vm.call("Feeds","officialTable",[try clubList.object(),standings])
                if standingsRows.count==20 {official=standingsRows;try db.set("table",official)}
                var byClub: [String:Int]=[:]
                for f in mapped {byClub[f.home]=f.homeID;byClub[f.away]=f.awayID}
                let next=nextFixture
                let priority=[clubID,next?.home ?? "",next?.away ?? ""]
                let order=byClub.keys.sorted{(priority.firstIndex(of:$0) ?? 9,$0)<(priority.firstIndex(of:$1) ?? 9,$1)}
                let loadCutoff=now
                var clubGames:[String:[Payload]]=[:]
                var incomplete=byClub.count != 20 || Set(standingsRows.map(\.club)).count != 20
                for id in order {
                    guard let pid=byClub[id] else{continue}
                    do {
                        async let squad=src.registered(pid,season:season);async let absent=src.absences(pid)
                        async let workload=try? src.recentClubFixtures(pid,before:loadCutoff)
                        let ready=try await (squad,absent)
                        let result:[Player]=try vm.call("Feeds","squad",[id,ready.0,ready.1,try (book?.players ?? []).object(),season,now])
                        guard result.count>=11 else{throw GameError.message("coverage")};players(id,result)
                        if anchors != nil,result.allSatisfy({$0.statsCovered==true && $0.availability != "unknown"}){
                            try db.set("registered-v1-"+id,RegisteredRoster(season:season,observed:now,players:result))
                        }
                        clubGames[id]=await workload
                    }catch{incomplete=true;if ["rate","access"].contains(error.localizedDescription){throw error}}
                }
                try persist()
                // New and corrected official reports are keyed to the provider revision in the schedule.
                var known:[String:String]=try db.get("report-revisions-v3") ?? [:]
                var lastCheck:[String:Double]=try db.get("report-checks-v3") ?? [:]
                for f in mapped.filter({$0.status=="final"}).sorted(by:{ $0.round>$1.round }) {
                    guard let pid=f.providerID else{continue}
                    let revision=revisions[pid].flatMap{$0.isEmpty ? nil:$0}
                    if let revision,known[f.id]==revision{continue}
                    if revision==nil,now-(lastCheck[f.id] ?? 0)<21600 {continue}
                    do {
                        let(raw,_)=try await src.fixture(pid,report:true)
                        guard let verified=try finalFixture(f,raw,before:now) else{incomplete=true;continue}
                        let people:[ReportPlayer]=try vm.call("Feeds","report",[try verified.object(),raw,try (book?.players ?? []).object()])
                        let complete=completeReport(people,for:f)
                        try db.realReport(f.id,people,complete:complete)
                        if !people.isEmpty {reportVersion+=1}
                        guard complete else{incomplete=true;continue}
                        known[f.id]=revision;lastCheck[f.id]=now
                        // Save progress before the next request, including when a later page hits the rate limit.
                        try db.set("report-revisions-v3",known);try db.set("report-checks-v3",lastCheck)
                    }catch{incomplete=true;if ["rate","access"].contains(error.localizedDescription){throw error}}
                }
                licensedOK = !incomplete;sourceState=incomplete ? "partial":"verified"
                try refreshRecentProfiles(clubGames:clubGames,teamIDs:byClub,before:loadCutoff)
                try persist()
            }catch{sourceState=error.localizedDescription=="access" ? "access":error.localizedDescription=="rate" ? "rate":"partial"}
        }else{
            // A cancelled sync keeps what arrived but does not count as an update.
            if Task.isCancelled {catchUp();return}
            sourceState=publicOK ? "public":"offline"
        }
        do {if publicOK || licensedOK {try recordUpdate(channel)};try db.set("source-status",sourceState);try persist()}catch{notice=error.localizedDescription}
        catchUp()
    }
    static func revisions(_ tree: [Payload])->[Int:String] {
        var out:[Int:String]=[:]
        func walk(_ nodes:[Payload]){for n in nodes {if let id=n["id"] as? Int,n["participants"] != nil,n["starting_at_timestamp"] != nil{out[id]=n["last_processed_at"] as? String ?? ""};for key in ["rounds","stages","fixtures"]{if let list=n[key] as? [Payload]{walk(list)}}}}
        walk(tree);return out
    }
    func persist() throws {
        if let book,let db,bookUnsaved {try db.set("season-v1",book);bookUnsaved=false}
        recomputeOutlook()
    }
    /// Replays every rated match, so only when something the ratings read has changed (Ratings.season).
    func recomputeOutlook() {
        guard let vm,let book else{return}
        let basis=book.clubs.flatMap{[$0.id,$0.official,$0.en]}+book.fixtures.flatMap{f in
            [f.id,f.home,f.away,f.day,f.status,(f.score ?? []).map(String.init).joined(separator:"-")]
        }
        if outlook != nil,basis==outlookInput {return}
        let input:Payload=["clubs":(try? book.clubs.object()) ?? [],"fixtures":(try? book.fixtures.object()) ?? []]
        guard let value:SeasonOutlook=try? vm.call("Ratings","season",[input]) else{return}
        outlookInput=basis
        if value != outlook {outlook=value}
    }
    func forecast(_ id:String)->MatchForecast? {outlook?.forecasts[id]}
    func rating(_ club:String)->ClubRating? {outlook?.table.first{$0.club==club}}
    /// Opening the app (or regaining a connection) refreshes public fixtures, scores,
    /// kickoff times and scoring leaders, then rebuilds the ratings. Offline, the app
    /// keeps the saved season and bundled history, so nothing is blocked.
    func refreshOnOpen(force:Bool=false) async {
        guard automaticUpdates,book != nil,foreground,online==true,!syncing,!autoUpdating,
              force || now-autoUpdateStarted>Self.quickUpdateInterval else{return}
        autoUpdateStarted=now
        autoUpdating=true;defer{autoUpdating=false}
        syncStep(0.05,"model")
        await checkPolicyUpdate()
        guard !Task.isCancelled else{return}
        let full=force || lastFullUpdate.map{Date().timeIntervalSince($0)>Self.fullUpdateInterval} ?? true
        syncStep(0.15,"scores")
        if full {
            await refresh(channel:.openData)
            guard !Task.isCancelled else{return}
            if sourceState=="public" {
                lastFullUpdate=Date()
                try? db?.set("full-update",lastFullUpdate)
            }
        } else {
            await refresh(channel:.openfootball)
            guard !Task.isCancelled else{return}
            syncStep(0.6,"leaders")
            await refresh(channel:.calendar)
            guard !Task.isCancelled else{return}
        }
        let publicOK=sourceState=="public"
        if full && hasProvider {syncStep(0.9,"provider");await refresh(channel:.sportmonks)}
        guard !Task.isCancelled else{return}
        if publicOK {
            lastAutoUpdate=Date()
            try? db?.set("auto-update",lastAutoUpdate)
        }
        syncStep(0.97,"ratings")
        recomputeOutlook()
    }
    /// Pull to refresh on the matchday, fixture list and table: the quick part of the
    /// open sync (scores, kickoff times and leaders), without the full-screen cover.
    func pullToRefresh() async {
        guard book != nil,!syncing,!autoUpdating else{return}
        await refresh(channel:.openfootball)
        guard !Task.isCancelled else{return}
        await refresh(channel:.calendar)
    }
    /// The first open of the day syncs first, on screen, with progress and a cancel button:
    /// scores and the full player data (squads, availability, bookings, minutes). Later
    /// opens that day, coming back to the app and regaining a connection do not repeat it.
    /// Simulations never wait for it: they run on saved data.
    func startOpenSync() {
        guard openSyncTask == nil,automaticUpdates,book != nil,foreground,online==true,!syncing,!autoUpdating,
              Self.openSyncDue(last:lastOpenSync,at:Date()) else{return}
        openSync=OpenSyncProgress(fraction:0,step:"model")
        openSyncTask=Task{[weak self] in
            await self?.refreshOnOpen(force:true)
            guard let self else{return}
            if !Task.isCancelled {
                // A sync cut short by a lost connection is tried again on the next open.
                if self.online==true {self.markOpenSync()}
                self.openSync=OpenSyncProgress(fraction:1,step:"done")
                try? await Task.sleep(for:.milliseconds(350))
            }
            self.openSync=nil;self.openSyncTask=nil
        }
    }
    /// Whether an open at `date` still needs the day's sync.
    static func openSyncDue(last:Date?,at date:Date,calendar:Calendar = .current)->Bool {
        guard let last else{return true}
        return !calendar.isDate(last,inSameDayAs:date) || last>date
    }
    private func markOpenSync() {
        lastOpenSync=Date()
        try? db?.set("open-sync",lastOpenSync)
    }
    /// Stop the sync shown on open; the app carries on with the data it has, and the
    /// cover does not come back until tomorrow.
    func cancelOpenSync() {
        openSyncTask?.cancel();openSyncTask=nil
        openSync=nil
        markOpenSync()
    }
    private func syncStep(_ fraction:Double,_ step:String) {
        guard let current=openSync,fraction>current.fraction else{return}
        openSync=OpenSyncProgress(fraction:fraction,step:step)
    }
    static let policyKey="match-policy-v1"
    /// The last few replaced policies that brought trained nets: a match keeps the nets it began with.
    static let pastPoliciesKey="match-policies-past-v1"
    static func pastPolicies(_ db:Database)->[String] {(try? db.get(pastPoliciesKey,as:[String].self)).flatMap{$0} ?? []}
    static let ratingsKey="player-ratings-v1"
    static let availabilityKey="availability-v1"
    static let matchRatingsKey="match-ratings-v1"
    /// Version of the match policy in use (bundled or downloaded), shown in Settings → Sync details.
    var policyVersionInUse:Int {vm?.policyVersion ?? 0}
    /// The downloadable updates that failed or were refused on the last check ("policy 17",
    /// "ratings 20261222", "availability …", or "manifest"); nil when the last check had no failure.
    @Published private(set) var modelUpdateIssue:String?
    /// Each open checks whether a newer trained match policy or newer player ratings
    /// have been published. Each is verified (hash, format; for the policy, known
    /// parameters in safe ranges) before it replaces the bundled or previously
    /// downloaded one; offline, the last good copy keeps working.
    func checkPolicyUpdate() async {
        guard let vm,let db,online==true else{return}
        guard let manifest=try? await matchSources.policyManifest() else{modelUpdateIssue="manifest";return}
        var issues:[String]=[]
        defer{modelUpdateIssue=issues.isEmpty ? nil:issues.joined(separator:", ")}
        let verified={(entry:ModelManifest.Entry) async throws -> Data in
            let data=try await self.matchSources.download(entry.url)
            guard SHA256.hash(data:data).map({String(format:"%02x",$0)}).joined()==entry.sha256 else{throw GameError.message("policy")}
            return data
        }
        if let entry=manifest.policy,entry.version>vm.policyVersion {
            do {
                let text=String(decoding:try await verified(entry),as:UTF8.self)
                guard try vm.applyPolicy(text)==entry.version else{throw GameError.message("policy")}
                if let old=(try? db.get(Self.policyKey,as:String.self)).flatMap({$0}),old.contains("\"nets\"") {
                    try db.set(Self.pastPoliciesKey,Array(([old]+Self.pastPolicies(db)).prefix(4)))
                }
                try db.set(Self.policyKey,text)
            } catch {issues.append("policy \(entry.version)")}
        }
        // Bodies and captured moves for the films. The films read them when a match screen opens and check
        // them once more themselves; an empty file with a newer version goes back to the bundled ones.
        for (name,entry) in manifest.film.sorted(by:{$0.key<$1.key}) where entry.version>LearnedFilm.version(name) {
            do {
                try LearnedFilm.store(try await verified(entry),name:name,version:entry.version)
            } catch {issues.append("\(name) \(entry.version)")}
        }
        if let entry=manifest.availability,entry.version>(availability?.version ?? 0) {
            do {
                let data=try await verified(entry)
                let file=try JSONDecoder().decode(AvailabilityFile.self,from:data)
                guard file.format==1,file.version==entry.version,
                      file.players.values.allSatisfy({["out","suspended","doubtful"].contains($0.status)}) else{throw GameError.message("availability")}
                try db.set(Self.availabilityKey,String(decoding:data,as:UTF8.self))
                availability=file
                seasonSquadCache.removeAll()
            } catch {issues.append("availability \(entry.version)")}
        }
        if let entry=manifest.matchRatings,entry.version>(matchRatings?.version ?? 0) {
            do {
                let data=try await verified(entry)
                let file=try JSONDecoder().decode(MatchRatingsFile.self,from:data)
                guard file.format==1,file.version==entry.version,
                      file.fixtures.values.allSatisfy({$0.values.allSatisfy{$0.values.allSatisfy{(1...10).contains($0)}}})
                else{throw GameError.message("match ratings")}
                try db.set(Self.matchRatingsKey,String(decoding:data,as:UTF8.self))
                matchRatings=file
            } catch {issues.append("match ratings \(entry.version)")}
        }
        if let entry=manifest.players,entry.version>(playerRatings?.version ?? 0) {
            do {
                let data=try await verified(entry)
                let file=try JSONDecoder().decode(PlayerRatingsFile.self,from:data)
                guard file.format==1,file.version==entry.version,file.players.count>=100,
                      file.players.values.allSatisfy({(1...100).contains($0.overall) && $0.attrs.values.allSatisfy{(1...100).contains($0)}})
                else{throw GameError.message("ratings")}
                try db.set(Self.ratingsKey,String(decoding:data,as:UTF8.self))
                playerRatings=file
                applyPlayerRatings()
            } catch {issues.append("ratings \(entry.version)")}
        }
    }
    /// Ratings of real matches, downloaded on every open when newer ones are published.
    @Published private(set) var matchRatings: MatchRatingsFile?
    private func loadMatchRatings(_ db:Database) {
        matchRatings=(try? db.get(Self.matchRatingsKey,as:String.self)).flatMap{$0}.flatMap{try? JSONDecoder().decode(MatchRatingsFile.self,from:Data($0.utf8))}
    }
    /// Published ratings of a real match by club and player; empty until it has been played and rated.
    func realRatings(_ fixture:Fixture)->[String:[String:Double]] {
        guard fixture.status=="final" else{return [:]}
        return matchRatings?.fixtures[fixture.id] ?? [:]
    }
    /// Post-match ratings of a simulated match by player, computed from its saved report
    /// (Engine.matchRatings), so matches saved by older versions have them too.
    func simulatedRatings(_ id:String)->[String:Double] {
        if let hit=ratedReport,hit.id==id{return hit.ratings}
        let rows=report(true,id),values=rate(rows)
        let ratings=Dictionary(zip(rows,values).compactMap{row,value in value.map{(row.id,$0)}},uniquingKeysWith:{a,_ in a})
        if !rows.isEmpty{ratedReport=(id,ratings)}
        return ratings
    }
    /// One player's ratings by fixture, simulated or real.
    func ratingHistory(_ player:Player,simulated:Bool)->[String:Double] {
        guard simulated else{
            let ids=[player.id,player.qid].compactMap{$0}
            var out:[String:Double]=[:]
            for fixture in book?.fixtures ?? [] {
                let sides=realRatings(fixture)
                out[fixture.id]=sides.values.lazy.compactMap{side in ids.lazy.compactMap{side[$0]}.first}.first
            }
            return out
        }
        if let hit=ratedHistory,hit.id==player.id{return hit.ratings}
        let entries=Array(appearances(true,player.id)),values=rate(entries.map(\.value))
        let ratings=Dictionary(uniqueKeysWithValues:zip(entries,values).compactMap{entry,value in value.map{(entry.key,$0)}})
        ratedHistory=(player.id,ratings)
        return ratings
    }
    private func rate(_ rows:[ReportPlayer])->[Double?] {
        guard !rows.isEmpty,let vm,let input=try? rows.object(),
              let values=try? vm.call("Engine","matchRatings",[input],as:[Double?].self),values.count==rows.count else{return []}
        return values
    }
    /// Real injuries and suspensions, downloaded on every open when a newer list is published.
    private(set) var availability: AvailabilityFile?
    private func loadAvailability(_ db:Database) {
        availability=(try? db.get(Self.availabilityKey,as:String.self)).flatMap{$0}.flatMap{try? JSONDecoder().decode(AvailabilityFile.self,from:Data($0.utf8))}
    }
    /// One parser for every player's lookup (realAbsence runs for each player of each squad).
    private static let isoDate=ISO8601DateFormatter()
    /// A published list says who is out now: it covers fixtures from a day before it was made
    /// until the player's expected return, or without one until `openAbsenceEnd`.
    func realAbsence(_ p:Player,kickoff:Double?)->(String,Double?)? {
        guard let file=availability,let e=file.players[p.id] ?? p.qid.flatMap({file.players[$0]}),
              e.status=="out" || e.status=="suspended",
              let made=Self.isoDate.date(from:file.generatedAt)?.timeIntervalSince1970 else{return nil}
        let until=e.until.flatMap{Self.isoDate.date(from:$0+"T00:00:00Z")?.timeIntervalSince1970}
        if let kickoff {
            guard kickoff>=made-86400,kickoff<(until ?? Self.openAbsenceEnd(made:made,club:p.club,fixtures:book?.fixtures ?? [])) else{return nil}
        }
        return (e.status=="suspended" ? "suspended":"injured",until)
    }
    /// How far an absence without a return date reaches: ten days after the list was made,
    /// and always the club's next match, which can be further away over the winter or an
    /// international break (a ban, above all, is served in that match). Never over 21 days.
    static func openAbsenceEnd(made:Double,club:String,fixtures:[Fixture])->Double {
        let next=fixtures.filter{($0.home==club || $0.away==club) && $0.status != "final"}
            .compactMap(\.kickoff).filter{$0>made && $0<=made+21*86400}.min()
        return max(made+10*86400,(next ?? 0)+1)
    }
    /// The club's players as they stand for its next match (real injuries and bans).
    func currentSquad(_ club:String)->[Player] {
        seasonSquad(club,before:upcomingFixtures(for:club,at:now).first?.id)
    }
    /// Whether a player from `currentSquad` can play: the reason he is out, a doubt from the
    /// published list, or available. Unverified without a list from the last ten days.
    func squadStatus(_ p:Player)->(text:String,out:Bool) {
        if p.seasonAbsence != nil {return (seasonAbsenceText(p,l:self),true)}
        guard p.availability=="unknown" else{return (health(p.availability),["out","suspended"].contains(p.availability))}
        guard let file=availability,let made=Self.isoDate.date(from:file.generatedAt)?.timeIntervalSince1970,
              now<made+10*86400 else{return (health("unknown"),false)}
        let entry=file.players[p.id] ?? p.qid.flatMap{file.players[$0]}
        let until=entry?.until.flatMap{Self.isoDate.date(from:$0+"T00:00:00Z")?.timeIntervalSince1970}
        if entry?.status=="doubtful",now<(until ?? .infinity) {return (health("doubtful"),false)}
        return (health("available"),false)
    }
    /// Bundled ratings, replaced by a newer downloaded copy.
    private(set) var playerRatings: PlayerRatingsFile?
    /// Attach each player's rating. Runs whenever the season changes, so squads
    /// refreshed from public sources keep their ratings.
    private func applyPlayerRatings() {
        guard let file=playerRatings,let players=book?.players,
              players.contains(where:{p in
                  guard let r=file.players[p.id] else{return false}
                  return p.ratings?.version != file.version || Self.profileFills(p,r.profile) != nil
              }) else{return}
        book?.players=players.map{player in
            var updated=player
            if var rating=file.players[player.id] {
                rating.version=file.version;updated.ratings=rating
                if let filled=Self.profileFills(updated,rating.profile) {updated=filled}
            }
            return updated
        }
    }
    /// The player with the gaps public squad data left (date of birth, detailed
    /// positions, shirt number) filled from the ratings profile, or nil when there
    /// is nothing to fill.
    private static func profileFills(_ player:Player,_ profile:RatingProfile?)->Player? {
        guard let profile else{return nil}
        var updated=player,changed=false
        if updated.birthDate==nil,let day=profile.birthDate {updated.birthDate=day;changed=true}
        if updated.number==nil,let number=profile.number {updated.number=number;changed=true}
        if !(updated.positionEvidence ?? []).contains(where:{!$0.isGeneral}) {
            let detailed=(profile.positions ?? []).compactMap{PlayerPosition.slot($0)}
            if !detailed.isEmpty {updated.positionEvidence=detailed+(updated.positionEvidence ?? []).filter{$0.isGeneral};changed=true}
        }
        return changed ? updated : nil
    }
    /// The squad line (GK, DF, MF, FW) of a Wikidata playing position, for a player whose
    /// squad listing names none (Tools/supplement-roster.mjs does the same).
    static func line(_ position:PlayerPosition)->String? {
        let general=["Q201330":"GK","Q336286":"DF","Q193592":"MF","Q280658":"FW"]
        if let line=general[position.id] {return line}
        switch position.slot {
        case "GK": return "GK"
        case "CB","LB","RB","LWB","RWB","FB","SW": return "DF"
        case "DM","CM","LM","RM","WM","AM": return "MF"
        case "LW","RW","W","ST","CF","SS","FW": return "FW"
        default: return nil
        }
    }
    private static func mergeBiographies(_ roster:[Player],_ evidence:HTTP.Biographies)->[Player] {
        guard !evidence.countries.isEmpty else{return roster}
        return roster.map{player in
            guard let id=player.qid,let country=evidence.countries[id] else{return player}
            var updated=player
            updated.countries=country
            if let positions=PositionCatalog.bundled {
                updated.positionEvidence=positions.evidence(evidence.positions[id] ?? [])
            }
            if updated.role=="UNK",let line=updated.positionEvidence?.compactMap(Self.line).first {updated.role=line}
            updated.wikidataBirthDate=evidence.birthDates[id]
            updated.birthDate=updated.providerBirthDate ?? updated.wikidataBirthDate
            return updated
        }
    }
    private func finalFixture(_ fixture:Fixture,_ raw:Payload,before cutoff:Double) throws -> Fixture? {
        guard let vm,let current=book,let saved=self.fixture(fixture.id) else{return nil}
        let verified:Fixture?=try vm.call("Feeds","fixture",[try current.clubs.object(),try saved.object(),raw,now])
        guard let verified,verified.providerID==saved.providerID,verified.seasonID==saved.seasonID else{return nil}
        if saved.formVerifiedAt != verified.formVerifiedAt || saved.kickoff != verified.kickoff ||
           saved.score != verified.score || saved.status != verified.status {updateFixture(verified)}
        guard verified.status=="final",let kickoff=verified.kickoff,kickoff>0,kickoff<cutoff else{return nil}
        return verified
    }
    private func profiles(_ roster:[Player],history:[PastTeamReport],clubGames:[Payload]?,teamID:Int?,before cutoff:Double) throws -> [Player] {
        guard let vm else{throw GameError.message("coverage")}
        return try vm.call("Feeds","matchProfiles",[try roster.object(),try history.object(),clubGames as Any? ?? NSNull(),teamID as Any? ?? NSNull(),cutoff])
    }
    private func refreshRecentProfiles(clubGames:[String:[Payload]],teamIDs:[String:Int],before cutoff:Double) throws {
        guard let current=book, let db else{return}
        let finals=current.fixtures.filter{$0.status=="final" && ($0.kickoff ?? .infinity)<cutoff}
            .sorted{($0.kickoff ?? 0)>($1.kickoff ?? 0)}
        var reports:[String:[ReportPlayer]]=[:],updated:[Player]=[]
        let teams=Dictionary(grouping:current.players,by:\.club)
        for club in current.clubs {
            let roster=teams[club.id] ?? []
            var history:[PastTeamReport]=[]
            for (index,f) in finals.lazy.filter({$0.home==club.id || $0.away==club.id}).enumerated() {
                guard let kickoff=f.kickoff else{continue}
                if index>=5 && kickoff<cutoff-14*86400 {break}
                if reports[f.id]==nil {reports[f.id]=try db.report("real",f.id)}
                history.append(PastTeamReport(fixtureID:f.id,status:f.status,providerID:f.providerID,kickoff:kickoff,
                                              rows:(reports[f.id] ?? []).filter{$0.club==club.id}))
            }
            let fresh=try profiles(roster,history:history,clubGames:clubGames[club.id],teamID:teamIDs[club.id],before:cutoff)
            updated+=fresh
        }
        guard let vm else{throw GameError.message("coverage")}
        book?.players=try vm.call("Engine","applyTraitReferences",[try updated.object()],as:[Player].self)
    }
    private func completeReport(_ rows:[ReportPlayer],for fixture:Fixture)->Bool {
        [fixture.home,fixture.away].allSatisfy { club in
            let team=rows.filter{$0.club==club}
            return team.count>=11 && team.contains{($0.stats["minutes"] ?? 0)>0}
        }
    }
    var nextFixture: Fixture? {
        upcomingFixtures(for:clubID,at:now).first
    }
    func upcomingFixtures(for team:String,at time:Double)->[Fixture] {
        let today=String(Date(timeIntervalSince1970:time).ISO8601Format().prefix(10))
        let matches=(book?.fixtures ?? []).filter { fixture in
            (fixture.home==team || fixture.away==team) && fixture.status != "final"
                && (fixture.kickoff.map{$0>time} ?? (fixture.day>=today))
        }
        // A rescheduled game can be played after a later round. A date-only fixture
        // follows confirmed kickoffs on that date, without inventing a kickoff time.
        return matches.map { fixture in
            (fixture.kickoff.map { String(Date(timeIntervalSince1970:$0).ISO8601Format().prefix(10)) } ?? fixture.day, fixture)
        }.sorted { a,b in
            (a.0,a.1.kickoff ?? .infinity,a.1.round,a.1.id) < (b.0,b.1.kickoff ?? .infinity,b.1.round,b.1.id)
        }.map { $0.1 }
    }
    func gate(_ f: Fixture)->String {
        let used=abandonedIDs.contains(f.id) || saved.contains{$0.id==f.id} || returnableMatches.contains{$0.id==f.id}
        return (try? vm?.call("Device","eligible",[try f.object(),now,used],as:String.self)) ?? "closed"
    }
    /// The simulation was stopped with too few players: used up, but without a result.
    func wasAbandoned(_ id:String)->Bool {abandonedIDs.contains(id)}
    private var seasonSquadCache:[String:[Player]]=[:]
    private struct SeasonEffect: Decodable {
        let seasonAbsence: String?
        let absentUntil: Double?
        let bannedMatches, seasonYellows: Int?
        let simulatedAppearances: [RecordedAppearance]?
    }
    /// A club's players as they stand before one fixture: suspensions from the real bookings
    /// of earlier fixtures. Injuries, cards and minutes from simulated fixtures do not carry
    /// over (user rule: every match starts from the real squad status and real fitness).
    func seasonSquad(_ club: String,before fixtureID: String?,from source: [Player]?=nil)->[Player] {
        let players=source ?? (book?.players ?? []).filter{$0.club==club}
        guard let fixtureID,let vm,let book else{return players}
        let key=[club,fixtureID,String(reportVersion),book.rosterHash,String(players.count),String(availability?.version ?? 0)].joined(separator:"|")
        if source==nil,let cached=seasonSquadCache[key]{return cached}
        do {
            let fixtures=book.fixtures.filter{$0.home==club || $0.away==club}
            // No simulated reports: only real bookings decide suspensions.
            let input:Payload=["club":club,"fixture":fixtureID,"fixtures":try fixtures.object(),
                               "simulated":[String:Any](),"bookings":try (book.publicBookings ?? [:]).object(),
                               "squad":players.map(\.id)]
            let effects:[String:SeasonEffect]=try vm.call("Engine","seasonConsequences",[input])
            let kickoff=book.fixtures.first{$0.id==fixtureID}?.kickoff
            let adjusted=players.map{p->Player in
                var q=p
                // Real injury and suspension lists come first; real bookings fill in the rest.
                if let real=realAbsence(p,kickoff:kickoff) {
                    q.seasonAbsence=real.0;q.absentUntil=real.1;q.bannedMatches=real.0=="suspended" ? 1:nil
                    return q
                }
                guard let e=effects[p.id] ?? p.qid.flatMap({effects[$0]}) else{return q}
                q.seasonAbsence=e.seasonAbsence;q.absentUntil=e.absentUntil;q.bannedMatches=e.bannedMatches
                q.seasonYellows=e.seasonYellows;q.simulatedAppearances=e.simulatedAppearances
                return q
            }
            if source==nil {
                if seasonSquadCache.count>40{seasonSquadCache.removeAll()}
                seasonSquadCache[key]=adjusted
            }
            return adjusted
        }catch{return players}
    }
    func draft(_ id: String)->Draft {(try? db?.get("draft-"+id)) ?? Draft()}
    func lineup(_ id: String,_ d: Draft,before fixtureID: String?=nil)->[String?] {
        let kickoff=fixtureID.flatMap{fid in book?.fixtures.first{$0.id==fid}?.kickoff}
        return (try? vm?.call("Device","draft",[try seasonSquad(id,before:fixtureID).object(),d.shape,try d.ids.object(),(d.layout as Any?) ?? NSNull(),(kickoff as Any?) ?? NSNull()],as:[String?].self)) ?? []
    }
    func saveDraft(_ id: String,_ d: Draft) {
        do {
            guard let db else { return }
            try db.set("draft-"+id,d)
            draftRevision += 1
        } catch { notice=error.localizedDescription }
    }
    /// Ability each player in a planned lineup loses for standing out of position, in percent.
    func positionFits(_ fixture:String,side:Int,shape:String,ids:[String?],layout:[[Double]]?=nil)->[Double?] {
        guard let vm,let value=try? ids.object() else{return []}
        return (try? vm.call("Device","positionFits",[fixture,side,shape,value,(layout as Any?) ?? NSNull()],as:[Double?].self)) ?? []
    }
    /// The eleven slots of a formation, or of a board placed by hand, in metres.
    func board(_ shape:String,layout:[[Double]]?=nil)->[BoardSlot] {
        if layout==nil,let cached=boardCache[shape] {return cached}
        guard let vm,let slots=try? vm.call("Device","board",[shape,(layout as Any?) ?? NSNull()],as:[BoardSlot].self) else{return []}
        if layout==nil {boardCache[shape]=slots}
        return slots
    }
    func reshape(_ old:String,_ new:String,ids:[String?],roles:[String:String],layout:[[Double]]?=nil)->[String?] {
        guard let vm else{notice="coverage";return ids}
        do {
            let players=roles.map{["id":$0.key,"role":$0.value]}
            return try vm.call("Engine","reshape",[old,new,try ids.object(),players,(layout as Any?) ?? NSNull()])
        }catch{notice=error.localizedDescription;return ids}
    }
    private func recent(_ src:FootballSource,_ club:String,before time:Double,base:[Player]) async throws -> [PastTeamReport] {
        guard let vm,let db else{throw GameError.message("coverage")}
        let games=(book?.fixtures ?? []).filter{[$0.home,$0.away].contains(club) && $0.status=="final" && $0.providerID != nil && ($0.kickoff ?? .infinity)<time}
            .sorted{($0.kickoff ?? 0)>($1.kickoff ?? 0)}
        var history:[PastTeamReport]=[]
        for (index,f) in games.enumerated() {
            if index>=5 && (f.kickoff ?? 0)<time-14*86400 {break}
            guard let id=f.providerID else{continue}
            let raw:Payload
            do {raw=try await src.fixture(id,report:true).0}
            catch {
                let cached=try db.report("real",f.id).filter{$0.club==club}
                guard !cached.isEmpty,let kickoff=f.kickoff else{throw error}
                history.append(PastTeamReport(fixtureID:f.id,status:f.status,providerID:id,kickoff:kickoff,rows:cached))
                continue
            }
            guard let verified=try finalFixture(f,raw,before:time),let kickoff=verified.kickoff else{continue}
            let rows:[ReportPlayer]=try vm.call("Feeds","report",[try verified.object(),raw,try base.object()])
            try db.realReport(f.id,rows,complete:completeReport(rows,for:f))
            if !rows.isEmpty {reportVersion+=1}
            let stored=try db.report("real",f.id)
            history.append(PastTeamReport(fixtureID:f.id,status:verified.status,providerID:id,kickoff:kickoff,rows:stored.filter{$0.club==club}))
        }
        return history
    }
    private struct MatchInputs {
        var teams:[[Player]]
        var selections=[Draft(),Draft()]
        var kits:[String?]=[nil,nil]
        var mode="open"
        var rosterDate:String?
        var availabilityAsOf:Double?
    }
    private struct RegisteredRoster:Codable {
        let season:Int
        let observed:Double
        let players:[Player]
    }
    private func requireOpen(_ f:Fixture)throws {
        let reason=gate(f)
        guard reason=="open" else{throw GameError.message(reason)}
    }
    private func licensedCheck(_ src:FootballSource,_ f:Fixture) async throws -> (Payload,Fixture) {
        guard let vm,let pid=f.providerID,let sid=f.seasonID else{throw GameError.message("coverage")}
        let (raw,_)=try await matchSources.licensedFixture(src,pid)
        guard let current=fixture(f.id),
              let checked:Fixture=try vm.call("Feeds","fixture",[try (book?.clubs ?? []).object(),try current.object(),raw,now],as:Fixture?.self),
              checked.providerID==pid,checked.seasonID==sid else{throw GameError.message("coverage")}
        if ["live","final"].contains(current.status),checked.status=="scheduled"{return (raw,current)}
        updateFixture(checked);try persist()
        return (raw,checked)
    }
    private func matchSchedule(_ f:Fixture,channel:DataUpdateChannel) async throws -> Bool {
        guard let vm else{return false}
        if channel == .sportmonks {
            guard let token=matchSources.token() else{return false}
            let src=FootballSource(token:token)
            var target=f
            if target.providerID==nil {
                let (sid,_)=try await src.season()
                let schedule=try await src.list("schedules/seasons/\(sid)")
                let list:[Fixture]=try vm.call("Feeds","schedule",[try (book?.clubs ?? []).object(),try [f].object(),schedule,now])
                guard let identified=list.first,identified.providerID != nil,identified.seasonID==sid else{return false}
                if ["final","live"].contains(f.status),identified.status=="scheduled"{return false}
                updateFixture(identified);try persist();target=identified
            }
            _=try await licensedCheck(src,target)
            return true
        }
        let wantsScores=channel == .openfootball || channel == .openData
        let wantsCalendar=channel == .calendar || channel == .openData
        guard wantsScores || wantsCalendar else{return false}
        async let scores:Payload? = wantsScores ? (try? await matchSources.fixtures()) : nil
        async let table:(Payload,Date?)? = wantsCalendar ? (try? await matchSources.calendar()) : nil
        let (doc,calendar)=await (scores,table)
        guard let current=fixture(f.id),
              let checked:Fixture=try vm.call("Feeds","openFixture",[try (book?.clubs ?? []).object(),try current.object(),
                  doc as Any? ?? NSNull(),calendar?.0 as Any? ?? NSNull(),now],as:Fixture?.self) else{return false}
        updateFixture(checked);try persist();return true
    }
    private func licensedInputs(_ f:Fixture,src:FootballSource) async throws -> MatchInputs {
        guard let vm,let sid=f.seasonID,let hid=f.homeID,let aid=f.awayID else{throw GameError.message("coverage")}
        async let h=src.registered(hid,season:sid);async let a=src.registered(aid,season:sid)
        async let ha=src.absences(hid);async let aa=src.absences(aid)
        let (rh,ra,hAbs,aAbs)=try await (h,a,ha,aa)
        let previous=book?.players ?? []
        let preHome:[Player]=try vm.call("Feeds","squad",[f.home,rh,hAbs,try previous.object(),sid,now])
        let preAway:[Player]=try vm.call("Feeds","squad",[f.away,ra,aAbs,try previous.object(),sid,now])
        let known=previous.filter{$0.club != f.home && $0.club != f.away}+preHome+preAway
        let loadCutoff=now
        async let homeForm=recent(src,f.home,before:loadCutoff,base:known)
        async let awayForm=recent(src,f.away,before:loadCutoff,base:known)
        async let otherHome=try? src.recentClubFixtures(hid,before:loadCutoff)
        async let otherAway=try? src.recentClubFixtures(aid,before:loadCutoff)
        let histories=try await (homeForm,awayForm)
        let clubGames=await (otherHome,otherAway)
        let datedRoster=known
        // Fetch the authoritative fixture after the roster network requests, immediately before reserving it.
        let (raw,checked)=try await licensedCheck(src,f)
        try requireOpen(checked)
        guard let sidelined=raw["sidelined"] as? [Payload] else{throw GameError.message("coverage")}
        let base=try datedRoster.object()
        let hp0:[Player]=try vm.call("Feeds","squad",[f.home,rh,sidelined+hAbs,base,sid,now])
        let ap0:[Player]=try vm.call("Feeds","squad",[f.away,ra,sidelined+aAbs,base,sid,now])
        let home=try profiles(hp0,history:histories.0,clubGames:clubGames.0,teamID:hid,before:loadCutoff)
        let away=try profiles(ap0,history:histories.1,clubGames:clubGames.1,teamID:aid,before:loadCutoff)
        let squads=home+away
        let ids=Set(squads.map(\.id))
        let comparison=known.filter{$0.club != f.home && $0.club != f.away && !ids.contains($0.id)}+squads
        let withReferences:[Player]=try vm.call("Engine","applyTraitReferences",[try squads.object(),try comparison.object()])
        let hp=withReferences.filter{$0.club==f.home},ap=withReferences.filter{$0.club==f.away}
        guard Set(hp.map(\.id)).isDisjoint(with:Set(ap.map(\.id))) else{throw GameError.message("coverage")}
        for (list,history) in [(hp,histories.0),(ap,histories.1)] where !history.isEmpty {
            guard list.contains(where:{($0.stats["minutes"] ?? 0)>0 || ($0.recent?["minutes"] ?? 0)>0}) else{throw GameError.message("coverage")}
        }
        guard hp.count>=11,ap.count>=11,(hp+ap).allSatisfy({$0.statsCovered==true && $0.availability != "unknown"}) else{throw GameError.message("coverage")}
        let actualHome:Draft=try vm.call("Feeds","selection",[raw,hid,try hp.object()])
        let actualAway:Draft=try vm.call("Feeds","selection",[raw,aid,try ap.object()])
        let kits:[String?]=try vm.call("Feeds","kits",[raw,try checked.object()])
        for (id,list) in [(f.home,hp),(f.away,ap)] {
            try db?.set("registered-v1-"+id,RegisteredRoster(season:sid,observed:now,players:list))
            players(id,list)
        }
        return MatchInputs(teams:[hp,ap],selections:[actualHome,actualAway],kits:kits,mode:"licensed",availabilityAsOf:(hp+ap).compactMap(\.availabilityUpdatedAt).min())
    }
    private func cachedInputs(_ f:Fixture,roster:OpenRoster,allowLicensed:Bool) throws -> MatchInputs {
        let clubs=[f.home,f.away]
        var inputs=MatchInputs(teams:[],rosterDate:roster.date),observations:[Double]=[]
        for club in clubs {
            // A fixture without a kickoff time yet can be played too, with the public squads.
            if allowLicensed,let kickoff=f.kickoff,let sid=f.seasonID,let cached:RegisteredRoster=try db?.get("registered-v1-"+club),
               cached.season==sid,cached.observed<=now,cached.observed>=kickoff-86400,cached.observed<kickoff,
               Self.rosterDate(roster.date,before:cached.observed),
               cached.players.allSatisfy({$0.club==club && ($0.availabilityUpdatedAt ?? 0)>=kickoff-86400}) {
                inputs.teams.append(cached.players);observations.append(cached.observed)
            }else{
                inputs.teams.append(try openSquad(club,roster:roster,with:clubs))
            }
        }
        inputs.availabilityAsOf=observations.min()
        if observations.count==2{inputs.mode="licensed";inputs.rosterDate=nil}
        else if !observations.isEmpty{inputs.mode="mixed"}
        return inputs
    }
    /// The results Feeds.teamForm can use; it skips every other fixture, so they are not sent.
    private func formFixtures(_ f:Fixture)->[Fixture] {
        let sides=[f.home,f.away]
        return (book?.fixtures ?? []).filter{
            $0.status=="final" && $0.providerID != nil && $0.formVerifiedAt != nil && (sides.contains($0.home) || sides.contains($0.away))
        }
    }
    /// A club's squad out of the open roster. Reading the two long player lists is most of the work, so the
    /// clubs of a matchday are read together and kept until the season or the roster changes.
    private func openSquad(_ club:String,roster:OpenRoster,with clubs:[String]) throws -> [Player] {
        let revision=roster.date+roster.hash
        if openSquadsRevision != revision {openSquads.removeAll();openSquadsRevision=revision}
        if let known=openSquads[club] {return known}
        guard let vm else{throw GameError.message("unconfirmed")}
        let wanted=Set(clubs+roundQueue.flatMap{[$0.home,$0.away]}).filter{openSquads[$0]==nil}.sorted()
        let squads:[String:[Player]]=try vm.call("Feeds","matchSquads",[wanted,try roster.players.object(),try (book?.players ?? []).object()])
        openSquads.merge(squads){_,new in new}
        guard let squad=squads[club] else{throw GameError.message("coverage")}
        return squad
    }
    private var openSquads:[String:[Player]]=[:]
    private var openSquadsRevision=""
    /// quick: play the whole match at once and record the result, without opening the match.
    func start(_ id:String,interactive:Bool=true,quick:Bool=false,channel:DataUpdateChannel = .cached) async {
        guard let vm,let db,let initial=fixture(id),let hc=club(initial.home),let ac=club(initial.away),book?.season=="2026/27" else{return}
        if interactive && opening{return}
        guard startingIDs.insert(id).inserted else{return}
        if interactive{opening=true}
        defer{startingIDs.remove(id);if interactive{opening=false}}
        do {
            // Any fixture can be simulated at any time, online or offline. The only
            // limit is one attempt per fixture, enforced by the reservation below.
            guard foreground else{throw GameError.message("offline")}
            let manager=clubID
            let connected=online==true
            if connected {try? await ensureMatchClock()}
            var updated=connected && channel != .cached ? ((try? await matchSchedule(initial,channel:channel)) ?? false) : false
            guard let f=fixture(id) else{throw GameError.message("unconfirmed")}
            try requireOpen(f)
            let wantsRoster=channel == .roster || channel == .openData
            let wantsLabels=channel == .wikidata || channel == .openData
            let fresh=wantsRoster && connected ? try? await fetchOpenRoster(before:now) : nil
            if fresh != nil {updated=true}
            if wantsLabels && connected {
                let ids=Array(Set((fresh?.players ?? book?.players ?? []).filter{$0.club==f.home || $0.club==f.away}.compactMap(\.qid))).sorted()
                if await updateLabels(ids){updated=true}
            }
            var inputs:MatchInputs?
            if channel == .sportmonks,connected,updated,let token=matchSources.token(){
                inputs=try? await licensedInputs(f,src:FootballSource(token:token))
                updated=inputs != nil
            }
            var material:MatchInputs
            if let inputs {material=inputs}
            else {
                let currentRoster=try fresh ?? cachedRoster(before:now)
                material=try cachedInputs(f,roster:currentRoster,allowLicensed:true)
            }
            guard foreground else{throw GameError.message("offline")}
            guard let checked=fixture(id) else{throw GameError.message("unconfirmed")}
            try requireOpen(checked)
            // The manager controls their own club; any other fixture is watched.
            let controller=interactive ? (manager==f.home ? 0:manager==f.away ? 1:-1):-1
            if interactive && manager != clubID {throw GameError.message("control")}
            if !interactive && [f.home,f.away].contains(clubID){return}
            // Real suspensions from earlier bookings; nothing simulated carries forward.
            let given=material.teams
            material.teams=[f.home,f.away].enumerated().map{i,club in seasonSquad(club,before:f.id,from:given[i])}
            var drafts=material.selections
            if controller>=0,let chosen:Draft=try db.get("draft-"+manager){drafts[controller]=chosen}
            // A saved lineup can go stale when the data changes after it was picked: a player
            // injured, suspended, gone from the squad or given another player's number.
            // The manager is told who and why and changes the lineup themselves (user ask
            // 2026-12-17); the real lineup used for the other side gets the best available
            // player in each such slot.
            if controller>=0 {
                let issues=Self.lineupIssues(drafts[controller],squad:material.teams[controller],known:book?.players ?? [])
                if !issues.isEmpty {throw GameError.message(Self.lineupNotice(issues))}
            }
            for i in drafts.indices where i != controller && !drafts[i].ids.isEmpty {
                drafts[i]=Self.repairedDraft(drafts[i],squad:material.teams[i]) { ids in
                    try? vm.call("Device","draft",[try material.teams[i].object(),drafts[i].shape,try ids.object(),(drafts[i].layout as Any?) ?? NSNull(),(f.kickoff as Any?) ?? NSNull()],as:[String?].self)
                }
            }
            let start=now
            let form:[[String:Double]]=try vm.call("Feeds","teamForm",[try checked.object(),try formFixtures(checked).object(),try (book?.clubs ?? []).object(),start,book?.season ?? ""])
            var input:Payload=["f":try checked.object(),"clubs":try [hc,ac].object(),"players":try material.teams.object(),"drafts":try drafts.object(),
                "now":start,"verifiedAt":start,"seed":Int.random(in:1...Int(UInt32.max)),"controlled":controller,"verified":true,
                "kits":try material.kits.object(),"teamForm":form,"dataMode":material.mode,"dataChannel":channel.rawValue,"usedCachedData":!updated,
                "speed":matchSpeed]
            if let strength=forecast(checked.id){input["strength"]=try strength.object()}
            if let date=material.rosterDate{input["rosterAsOf"]=date}
            if let observation=material.availabilityAsOf{input["availabilityAsOf"]=observation}
            let state:String=try vm.call("Device","start",[input])
            try requireOpen(checked)
            try db.reserve(id,at:start,kickoff:checked.kickoff ?? start,state:state)
            if !quick {try vm.restore(state);resident.insert(id)}
            matches=try db.drafts()
            if updated {try recordUpdate(channel)}
            try persist()
            if quick {try await finishNow(id,started:state)}
            else if interactive{viewGame(id)}
        }catch{if interactive || quick{noticeFixture=id;notice=error.localizedDescription}}
    }
    /// Players in the manager's saved lineup for `fixture` who cannot play it, with why.
    func lineupIssues(_ club:String,before fixture:String?)->[LineupIssue] {
        let draft=draft(club)
        guard !draft.ids.isEmpty else{return []}
        return Self.lineupIssues(draft,squad:seasonSquad(club,before:fixture),known:book?.players ?? [])
    }
    /// Starters, then bench players, who cannot be named: injured, suspended (real bookings
    /// or this season's sent-offs), no longer in the squad, or wearing a starter's number.
    static func lineupIssues(_ draft:Draft,squad:[Player],known:[Player])->[LineupIssue] {
        let byID=Dictionary(squad.map{($0.id,$0)},uniquingKeysWith:{a,_ in a})
        let names=Dictionary(known.map{($0.id,$0)},uniquingKeysWith:{a,_ in a})
        var issues:[LineupIssue]=[],numbers=Set<Int>(),seen=Set<String>()
        func check(_ id:String,starter:Bool) {
            guard seen.insert(id).inserted else{return}
            guard let p=byID[id] else{
                issues.append(LineupIssue(id:id,player:names[id],reason:.left,starter:starter));return
            }
            let reason:LineupIssue.Reason?
            if p.availability=="out" || p.seasonAbsence=="injured" {reason = .injured}
            else if p.availability=="suspended" || p.seasonAbsence != nil {reason = .suspended}
            else if p.en.isEmpty || !(p.number.map{(1...99).contains($0)} ?? false) {reason = .unregistered}
            else if !numbers.insert(p.number!).inserted {reason = .number}
            else {reason=nil}
            if let reason {issues.append(LineupIssue(id:id,player:p,reason:reason,starter:starter))}
        }
        for id in draft.ids.compactMap({$0}) {check(id,starter:true)}
        for id in draft.bench ?? [] {check(id,starter:false)}
        return issues
    }
    /// The notice key for a kickoff stopped by `issues`: "lineup-players" and one line per player.
    static func lineupNotice(_ issues:[LineupIssue])->String {
        (["lineup-players"]+issues.map{"\($0.starter ? 1:0)\t\($0.reason.rawValue)\t\($0.id)"}).joined(separator:"\n")
    }
    /// A saved lineup brought up to date with the squad: unavailable starters replaced by
    /// `fill` (the engine's own pick for the empty slots) and the bench kept to players who
    /// can still be named, without a starter or a shirt number twice.
    static func repairedDraft(_ draft:Draft,squad:[Player],fill:([String?]) -> [String?]?) -> Draft {
        let byID=Dictionary(squad.map{($0.id,$0)},uniquingKeysWith:{a,_ in a})
        func eligible(_ id:String) -> Player? {
            guard let p=byID[id],!p.en.isEmpty,let n=p.number,(1...99).contains(n),
                  !["out","suspended"].contains(p.availability),p.seasonAbsence == nil else{return nil}
            return p
        }
        var out=draft
        var numbers=Set<Int>(),seen=Set<String>()
        let kept:[String?]=draft.ids.map{id in
            guard let id,let p=eligible(id),let n=p.number,!seen.contains(id),numbers.insert(n).inserted else{return nil}
            seen.insert(id);return id
        }
        // Ask the engine even when nothing was dropped: it also checks goalkeeper slots.
        if let filled=fill(kept),filled.count==kept.count,!filled.contains(where:{$0 == nil}) {out.ids=filled}
        else if kept != draft.ids {out.ids=kept}
        if let bench=draft.bench {
            let starting=Set(out.ids.compactMap{$0})
            var used=Set(out.ids.compactMap{$0}.compactMap{byID[$0]?.number}),named=Set<String>()
            out.bench=bench.filter{id in
                guard !starting.contains(id),!named.contains(id),let p=eligible(id),let n=p.number,used.insert(n).inserted else{return false}
                named.insert(id);return true
            }
        }
        return out
    }
    /// Plays the rest of a started match at once and records the result. A paused match is
    /// resumed first. The match room, if this match is on screen, shows the full-time view.
    /// The engine works on a copy away from the main thread, so the app stays usable. Until the result is
    /// stored nothing else touches the match (`finishing`).
    /// `started` is the state of a match that was only just set up and is not in the app's own engine.
    func finishNow(_ id:String,started:String?=nil) async throws {
        guard finishing[id]==nil,let vm,let db,var match=matches.first(where:{$0.id==id}) else{return}
        let token=UUID()
        finishing[id]=token
        defer{if finishing[id]==token {finishing[id]=nil}}
        if started==nil {try load(id)}
        let t=max(now,match.savedAt)
        if let paused=match.pausedAt,let f=fixture(id) {
            let _:String=try vm.call("Device","interrupt",[id,paused])
            let state:String=try vm.call("Device","resume",[id,t,try f.object()])
            try db.resume(id,at:t,kickoff:f.kickoff ?? match.kickoff,state:state)
            matches=try db.drafts()
            guard let resumed=matches.first(where:{$0.id==id}) else{return}
            match=resumed
        }
        let order=FinishOrder(id:id,state:try started ?? vm.save(id),time:t,policy:(try? db.get(Self.policyKey,as:String.self)).flatMap{$0},
                              past:Self.pastPolicies(db),share:shareMeta())
        // The engine with the least to do.
        let engine=finishers.indices.min{finisherLoad[$0]<finisherLoad[$1]}!
        finisherLoad[engine]+=1
        defer{finisherLoad[engine]-=1}
        let t1=Date();let result=try await playOut(order,on:engine);let t2=Date();defer{print("TIMING played",Int(t2.timeIntervalSince(t1)*1000),"stored",Int(Date().timeIntervalSince(t2)*1000))}
        // The season may have been started again meanwhile.
        guard finishing[id]==token,matches.contains(where:{$0.id==id && $0.start==match.start && $0.pausedAt==nil}) else{return}
        forecastEnds[id]=nil;displayRevision=""
        let watched=visibleID==id
        // Only a match on screen, or one that did not end as usual, goes back into the app's own engine.
        if watched || result.phase != "final" {try vm.restore(result.state);resident.insert(id)} else {release(id)}
        if result.phase=="final" {
            // Full time is stored here; the match room, if open, switches to its full-time view.
            if try db.finish(id,at:max(t,now),check:result.check,packed:result.packed,score:result.score,report:result.report) {
                reportVersion+=1;enqueue(shared:result.share)
            }
            saved=try db.saved();matches=try db.drafts();lastSave[id]=nil
            if watched {live=try vm.call("Device","tick",[id,max(t,now)])}
        }else{
            try storeTick(id,at:max(t,now),phase:result.phase,score:result.score,display:false,force:true)
        }
        if roundProgress==nil,finishing.count==1 {closeFinishers()}
    }
    /// In a hidden page, where the engine runs several times as fast. Should a page ever fail,
    /// the slower engine inside the app plays this match and the rest of this session.
    private func playOut(_ order:FinishOrder,on engine:Int) async throws -> FinishedMatch {
        if pagesWork {
            let slot=engine%pages.count
            if !pages[slot].prepare(policy:order.policy,past:order.past) {
                pages[slot]=PageFinisher();pages[slot].prepare(policy:order.policy,past:order.past)
            }
            let page=pages[slot]
            do {
                // A phone slow to open the page does not wait for it: the next match finds it ready.
                if try await page.ready(within:1.5) {return try await page.finish(order)}
            } catch {
                page.close()
                if foreground {pagesWork=false}
            }
        }
        return try await finishers[engine].finish(order)
    }
    private var pages=[PageFinisher(),PageFinisher()]
    private(set) var pagesWork=true
    func finishNowReporting(_ id:String) {
        guard finishing[id]==nil else{return}
        Task{do {try await finishNow(id)} catch {release(id);notice=error.localizedDescription}}
    }
    /// Matches being played to full time right now.
    @Published private(set) var finishing:[String:UUID]=[:]
    /// Two cores stay free for the app itself where there are more than three; every engine takes memory, so three at most.
    private let finishers=(0..<min(3,max(2,ProcessInfo.processInfo.activeProcessorCount-2))).map{_ in MatchFinisher()}
    private lazy var finisherLoad=finishers.map{_ in 0}
    private func closeFinishers() {
        let idle=finishers
        Task{for engine in idle {await engine.close()}}
        for page in pages {page.close()}
        pages=pages.map{_ in PageFinisher()}
    }
    /// How often the season was started again.
    private var resets=0
    /// Plays every fixture of a round that can still be simulated, other than the manager's
    /// own, straight to full time. Progress is published for the fixture list.
    @Published private(set) var roundProgress:(done:Int,total:Int)?
    func simulateRound(_ round:Int) async {
        guard roundProgress == nil,!opening else{return}
        let open=(book?.fixtures ?? []).filter{f in
            f.round==round && f.home != clubID && f.away != clubID && gate(f)=="open"
        }
        guard !open.isEmpty else{return}
        roundProgress=(0,open.count);opening=true
        defer{roundProgress=nil;opening=false;if finishing.isEmpty {closeFinishers()}}
        let season=resets
        if pagesWork,let db {
            let policy=(try? db.get(Self.policyKey,as:String.self)).flatMap{$0},past=Self.pastPolicies(db)
            for page in pages {page.prepare(policy:policy,past:past)}
        }
        if online==true {try? await ensureMatchClock()}
        roundQueue=open
        // As many matches at a time as there are engines; each engine works on its own thread.
        let lines=finishers.map{_ in Task{
            while foreground,resets==season,!roundQueue.isEmpty {
                let f=roundQueue.removeFirst()
                // The app stays usable meanwhile: the manager may have taken over one of these clubs.
                if f.home != clubID && f.away != clubID {let t3=Date();await start(f.id,interactive:false,quick:true);print("TIMING whole",Int(Date().timeIntervalSince(t3)*1000))}
                if let progress=roundProgress {roundProgress=(progress.done+1,progress.total)}
            }
        }}
        for line in lines {await line.value}
    }
    private var roundQueue:[Fixture]=[]
    /// The manager leaves a match running: the assistant makes the planned substitutions
    /// and the match plays on in the background until full time.
    func backgroundGame() {
        guard let id=visibleID,finishing[id]==nil,let vm,let db,let game=live,canControl(game),
              let match=matches.first(where:{$0.id==id}),match.pausedAt==nil else{leaveGame();return}
        do {
            let t=max(now,match.savedAt)
            let _:LiveGame=try vm.call("Device","autoManage",[id,t,true])
            let raw=try vm.save(id)
            guard try db.checkpoint(id,at:t,state:raw) else{throw GameError.message("database-write")}
            recordedCheckpoint(id,at:t);forecastEnds[id]=nil
            closeRoom(id);release(id)
            scheduleSettlement()
        }catch{notice=error.localizedDescription}
    }
    /// Back in the match room the manager takes the side over again from the assistant.
    private func takeOver(_ id:String) {
        guard let vm,let db,let match=matches.first(where:{$0.id==id}),match.pausedAt==nil,
              Self.isAutoManaged((try? db.state(id)) ?? nil) else{return}
        do {
            try load(id)
            let t=max(now,match.savedAt)
            let _:LiveGame=try vm.call("Device","autoManage",[id,t,false])
            let raw=try vm.save(id)
            if try db.checkpoint(id,at:t,state:raw){recordedCheckpoint(id,at:t)}
        }catch{}
    }
    /// Whether a saved match state was handed to the assistant (Device.autoManage).
    static func isAutoManaged(_ state:String?)->Bool {
        guard let data=state?.data(using:.utf8),
              let object=try? JSONSerialization.jsonObject(with:data) as? [String:Any] else{return false}
        return object["autoManage"] as? Bool == true
    }
    // MARK: Shared simulations
    // With the player's consent, each finished simulation is sent as an anonymous record
    // (Device.share: model version, seed, lineups, manager decisions, key events, player
    // report; no device or profile identifier) to the project's relay, which stores it in the
    // public repository for model training. Without a relay address in Info.plist nothing is
    // asked or sent. Records wait in a small local queue until a send succeeds.
    static let simShareKey="simShare",simShareQueueKey="simShareQueue"
    static let simShareEndpoint:URL?={
        guard let raw=Bundle.main.object(forInfoDictionaryKey:"TouchlineSimShareURL") as? String,
              let url=URL(string:raw),url.scheme=="https" else{return nil}
        return url
    }()
    var simShareAvailable:Bool {Self.simShareEndpoint != nil}
    /// nil until the player answers the one-time question.
    @Published var simShare:Bool?=UserDefaults.standard.object(forKey:LeagueStore.simShareKey) as? Bool
    @Published var askSimShare=false
    private var simShareSending=false
    func setSimShare(_ on:Bool) {
        simShare=on;askSimShare=false
        UserDefaults.standard.set(on,forKey:Self.simShareKey)
        if on {Task{await sendSharedSimulations()}}
        else {try? db?.set(Self.simShareQueueKey,[String]())}
    }
    /// What goes with a shared record; nil when nothing is shared.
    private func shareMeta()->String? {
        guard simShareAvailable,simShare != false else{return nil}
        let app=(Bundle.main.object(forInfoDictionaryKey:"CFBundleShortVersionString") as? String ?? "")+" ("+(Bundle.main.object(forInfoDictionaryKey:"CFBundleVersion") as? String ?? "")+")"
        return (try? JSONSerialization.data(withJSONObject:["app":app,"policy":policyVersionInUse] as [String:Any])).map{String(decoding:$0,as:UTF8.self)}
    }
    private func queueShare(_ id:String) {
        guard let meta=shareMeta().flatMap({try? JSONSerialization.jsonObject(with:Data($0.utf8))}) else{return}
        enqueue(shared:try? vm?.call("Device","share",[id,meta],as:String.self))
    }
    private func enqueue(shared record:String?) {
        guard let record,simShareAvailable,simShare != false,let db else{return}
        var queue=(try? db.get(Self.simShareQueueKey,as:[String].self)) ?? []
        queue.append(record)
        if queue.count>40 {queue.removeFirst(queue.count-40)}
        try? db.set(Self.simShareQueueKey,queue)
        if simShare==nil {askSimShare=true}else{Task{await sendSharedSimulations()}}
    }
    /// Sends the queued records, ten at a time, until none is left. Kept on network errors,
    /// server errors and rate limits; dropped once stored or refused as invalid.
    func sendSharedSimulations() async {
        guard !simShareSending,let url=Self.simShareEndpoint,let db else{return}
        simShareSending=true;defer{simShareSending=false}
        while simShare==true {
            let batch=Array(((try? db.get(Self.simShareQueueKey,as:[String].self)) ?? []).prefix(10))
            guard !batch.isEmpty else{return}
            var request=URLRequest(url:url,cachePolicy:.reloadIgnoringLocalCacheData,timeoutInterval:20)
            request.httpMethod="POST"
            request.setValue("application/json",forHTTPHeaderField:"Content-Type")
            request.setValue("TouchlineFootball/0.1 (iOS; Serie A)",forHTTPHeaderField:"User-Agent")
            request.httpBody=Data(("{\"records\":["+batch.joined(separator:",")+"]}").utf8)
            guard let (_,raw)=try? await URLSession.shared.data(for:request),let status=(raw as? HTTPURLResponse)?.statusCode else{return}
            guard (200..<300).contains(status) || ((400..<500).contains(status) && status != 429) else{return}
            let sent=Set(batch)
            let rest=((try? db.get(Self.simShareQueueKey,as:[String].self)) ?? []).filter{!sent.contains($0)}
            // A queue that cannot be saved would be sent again and again.
            do {try db.set(Self.simShareQueueKey,rest)} catch {return}
        }
    }
    /// Starts the season save again: every simulated result, unfinished simulation and
    /// abandoned attempt is deleted, so each fixture can be simulated once more. Real data,
    /// lineups and settings stay.
    func resetSeason() {
        guard let db else{return}
        do {
            if let id=visibleID {closeRoom(id)}
            for id in resident {let _:Bool?=try? vm?.call("Device","release",[id])}
            resident.removeAll();forecastEnds.removeAll();lastSave.removeAll()
            finishing.removeAll();resets+=1
            try db.resetSimulations()
            saved=try db.saved();matches=try db.drafts();abandonedIDs=try db.abandonedIDs()
            reportVersion+=1;seasonSquadCache.removeAll()
            scheduleSettlement()
        }catch{notice=error.localizedDescription}
    }
    func openGame(_ id:String,channel:DataUpdateChannel = .cached) async {
        guard finishing[id]==nil,let match=matches.first(where:{$0.id==id}) else{return}
        if match.pausedAt==nil{takeOver(id);viewGame(id);return}
        guard !opening,let vm,let db,let f=fixture(id) else{return}
        opening=true;defer{opening=false}
        do {
            guard foreground else{throw GameError.message("offline")}
            let connected=online==true
            var updated=connected && channel != .cached ? ((try? await matchSchedule(f,channel:channel)) ?? false) : false
            if connected && (channel == .roster || channel == .openData) {
                if (try? await fetchOpenRoster(before:now)) != nil{updated=true}
            }
            if connected && (channel == .wikidata || channel == .openData) {
                let ids=Array(Set((book?.players ?? []).filter{$0.club==f.home || $0.club==f.away}.compactMap(\.qid))).sorted()
                if await updateLabels(ids){updated=true}
            }
            guard let checked=fixture(id) else{throw GameError.message("unconfirmed")}
            if updated{try recordUpdate(channel);try persist()}
            guard let paused=matches.first(where:{$0.id==id})?.pausedAt else{throw GameError.message("closed")}
            guard foreground else{throw GameError.message("offline")}
            try load(id)
            // Older migrated drafts may not yet carry the pause marker inside the engine snapshot.
            let _:String=try vm.call("Device","interrupt",[id,paused])
            let t=now
            let state:String=try vm.call("Device","resume",[id,t,try checked.object()])
            try db.resume(id,at:t,kickoff:checked.kickoff ?? match.kickoff,state:state)
            forecastEnds[id]=nil
            matches=try db.drafts()
            viewGame(id)
        }catch{
            release(id)
            noticeFixture=id
            notice=error.localizedDescription
        }
    }
    /// The notice's "Try again": the start or resume that failed, once more.
    func retryNotice() async {
        guard let id=noticeFixture else{notice="";return}
        notice=""
        if matches.contains(where:{$0.id==id}) {await openGame(id)} else {await start(id)}
    }
    private func viewGame(_ id:String) {
        guard matches.contains(where:{$0.id==id && $0.pausedAt==nil}) else{return}
        do {
            try load(id);visibleID=id;try tick(id,at:now,display:true)
            // A hold left by a closed app (lineup screen open at the time) is released on return.
            holdMatch(false)
        }catch{closeRoom(id);notice=error.localizedDescription}
    }
    /// A sheet in the match room showed the notice inline, so it is not shown again.
    /// If the failure closed the match room, the notice stays for the screen below.
    func consumeMatchNotice() { if live != nil { notice="" } }
    func leaveGame() {
        guard let id=visibleID else{return}
        // The result is on its way: leave the screen, it is stored when it is there.
        if finishing[id] != nil {closeRoom(id);return}
        do {
            if let game=live,canControl(game),let match=matches.first(where:{$0.id==id}),match.pausedAt==nil {
                try interrupt(match,at:now)
            }
            closeRoom(id)
            release(id)
        }catch{notice=error.localizedDescription}
    }
    private func closeRoom(_ id:String){
        if visibleID==id {visibleID=nil;live=nil}
    }
    private func release(_ id:String){
        forecastEnds[id]=nil
        if resident.remove(id) != nil {let _:Bool?=try? vm?.call("Device","release",[id])}
    }
    private func load(_ id:String)throws {
        guard !resident.contains(id),let vm,let db else{return}
        guard let state=try db.state(id) else{throw GameError.message("missing")}
        try vm.restore(state);resident.insert(id)
    }
    private func interrupt(_ match:MatchDraft,at time:Double)throws {
        guard let vm,let db else{return}
        try load(match.id)
        do {
            // Settle first if the final whistle already happened before the interruption.
            try tick(match.id,at:time,display:false,force:false)
            guard matches.contains(where:{$0.id==match.id}) else{return}
            let raw:String=try vm.call("Device","interrupt",[match.id,time])
            try db.interrupt(match.id,at:time,state:raw)
            matches=try db.drafts()
            closeRoom(match.id)
        }catch{release(match.id);throw error}
    }
    // A started simulation stays available until it reaches full time.
    var returnableMatches:[MatchDraft] {matches}
    private var lastQuietTick:Double = -.infinity
    func catchUp(force: Bool=false) {
        guard let vm else{return}
        let t=now
        var quiet:[String]=[]
        for match in matches where match.pausedAt==nil && finishing[match.id]==nil {
            do {
                try load(match.id)
                if match.id==visibleID {try tick(match.id,at:t,display:true,force:force)}
                else {quiet.append(match.id)}
            }catch{notice=error.localizedDescription}
        }
        // Matches nobody is watching only need their clock and score kept current. While
        // a match is on screen this runs five times a second, so the others advance every
        // few seconds instead (each tick still catches up all the time that passed).
        guard !quiet.isEmpty, force || visibleID == nil || t-lastQuietTick>=5 else{return}
        lastQuietTick=t
        struct Update:Decodable {let id:String;let phase:String?;let score:[Int]?;let error:String?}
        do {
            let updates:[Update]=try vm.call("Device","tickQuietMany",[quiet,t])
            for update in updates {
                guard let phase=update.phase,let score=update.score else{notice=update.error ?? "engine";continue}
                do{try storeTick(update.id,at:t,phase:phase,score:score,display:false,force:force)}
                catch{notice=error.localizedDescription}
            }
        }catch{notice=error.localizedDescription}
    }
    private func tick(_ id:String,at t:Double,display:Bool,force:Bool=false)throws {
        guard let vm else{return}
        let phase:String,score:[Int]
        if display {
            let previous=live?.fixture==id ? displayRevision:""
            let frame:DisplayFrame=try vm.call("Device","tickChanges",[id,t,previous])
            let state=try frame.applying(to:live,fixture:id)
            phase=state.phase;score=state.score
            if phase != "abandoned" {live=state;displayRevision=frame.revision}
        }else{
            struct Tick:Decodable {let phase:String;let score:[Int]}
            let state:Tick=try vm.call("Device","tickQuiet",[id,t]);phase=state.phase;score=state.score
        }
        try storeTick(id,at:t,phase:phase,score:score,display:display,force:force)
    }
    private func storeTick(_ id:String,at t:Double,phase:String,score:[Int],display:Bool,force:Bool)throws {
        guard let vm,let db else{return}
        let final=phase=="final"
        guard matches.contains(where:{$0.id==id && $0.pausedAt==nil}) else{return}
        if phase=="abandoned" {
            let raw=try vm.save(id)
            try db.abandon(id,at:t,state:raw)
            abandonedIDs=try db.abandonedIDs();matches=try db.drafts()
            if visibleID==id {notice="abandoned"}
            closeRoom(id);release(id);lastSave[id]=nil
            return
        }
        if final || force || t-(lastSave[id] ?? 0)>25 {
            let raw=try vm.save(id)
            if final {
                let report:[ReportPlayer]=try vm.call("Device","report",[id])
                if try db.finish(id,at:t,state:raw,score:score,report:report){reportVersion+=1;queueShare(id)}
                saved=try db.saved();matches=try db.drafts();lastSave[id]=nil
                if visibleID==id && !display {live=try vm.call("Device","tick",[id,t])}
                if visibleID != id && !display {release(id)}
            }else if try db.checkpoint(id,at:t,state:raw){
                recordedCheckpoint(id,at:t)
            }
        }
    }
    private func recordedCheckpoint(_ id:String,at t:Double) {
        lastSave[id]=t
        if let i=matches.firstIndex(where:{$0.id==id}) {
            matches[i]=MatchDraft(id:id,kickoff:matches[i].kickoff,savedAt:t,pausedAt:nil,start:matches[i].start)
        }
    }
    @discardableResult func command(_ kind:String,_ value:Any)->Bool {
        guard let vm,let db,let state=live,canControl(state),finishing[state.fixture]==nil,
              let draft=matches.first(where:{$0.id==state.fixture && $0.pausedAt==nil}) else{notice="control";return false}
        let id=state.fixture,t=max(now,draft.savedAt)
        do {
            let view:LiveGame=try vm.call("Device","command",[id,t,state.controlled,kind,value])
            let raw=try vm.save(id)
            guard try db.checkpoint(id,at:t,state:raw) else{throw GameError.message("database-write")}
            forecastEnds[id]=nil;live=view;displayRevision="";recordedCheckpoint(id,at:t)
            return true
        }catch {
            // Rebuild from the committed draft, including any commands that succeeded before this one.
            release(id);displayRevision=""
            do {try load(id);try tick(id,at:t,display:true)}catch{closeRoom(id)}
            notice=error.localizedDescription;return false
        }
    }
    /// Watched and managed matches can both change speed. The checkpoint keeps the new pace.
    @discardableResult func setSpeed(_ value:Int)->Bool {
        guard Self.matchSpeeds.contains(value) else{return false}
        matchSpeed=value;UserDefaults.standard.set(value,forKey:"matchSpeed")
        guard let vm,let db,let state=live,state.phase=="playing" || state.phase=="break",finishing[state.fixture]==nil,
              let draft=matches.first(where:{$0.id==state.fixture && $0.pausedAt==nil}) else{return false}
        let id=state.fixture,t=max(now,draft.savedAt)
        do {
            let view:LiveGame=try vm.call("Device","speed",[id,t,value])
            let raw=try vm.save(id)
            guard try db.checkpoint(id,at:t,state:raw) else{throw GameError.message("database-write")}
            forecastEnds[id]=nil;live=view;displayRevision="";recordedCheckpoint(id,at:t)
            return true
        }catch {
            release(id);displayRevision=""
            do {try load(id);try tick(id,at:t,display:true)}catch{closeRoom(id)}
            notice=error.localizedDescription;return false
        }
    }
    /// The match clock stands still while the manager has the lineup or instructions screen open,
    /// as in FM. The hold is checkpointed, so a relaunch finds the same moment.
    @discardableResult func holdMatch(_ on:Bool)->Bool {
        guard let vm,let db,let state=live,on ? canControl(state) : true,finishing[state.fixture]==nil,
              let draft=matches.first(where:{$0.id==state.fixture && $0.pausedAt==nil}) else{return false}
        let id=state.fixture,t=max(now,draft.savedAt)
        do {
            let view:LiveGame=try vm.call("Device","hold",[id,t,on])
            let raw=try vm.save(id)
            guard try db.checkpoint(id,at:t,state:raw) else{throw GameError.message("database-write")}
            forecastEnds[id]=nil;live=view;displayRevision="";recordedCheckpoint(id,at:t)
            return true
        }catch {
            release(id);displayRevision=""
            do {try load(id);try tick(id,at:t,display:true)}catch{closeRoom(id)}
            notice=error.localizedDescription;return false
        }
    }
    func canControl(_ game:LiveGame)->Bool {
        (game.phase=="playing" || game.phase=="break") && game.teams.indices.contains(game.controlled) && game.teams[game.controlled].club==clubID
    }
    func publicReport(_ id:String)->PublicMatchReport? {
        fixture(id).flatMap { publicReport($0) }
    }
    func publicReport(_ f:Fixture)->PublicMatchReport? {
        guard f.status=="final",let report=book?.publicReports?[f.id],
              f.score==report.score else{return nil}
        return report
    }
    func publicBookings(_ fixture: Fixture) -> PublicBookingReport? {
        guard fixture.status == "final", let report = book?.publicBookings?[fixture.id],
              report.score == fixture.score, !report.events.isEmpty else { return nil }
        return report
    }
    func standings(_ sim:Bool)->[Standing]{
        guard let vm,let book else{return []};if !sim && usesOfficialTable{return official}
        if let cached=tableCache[sim]{return cached}
        var games=book.fixtures
        if sim {
            let finished=Dictionary(uniqueKeysWithValues:saved.map{($0.id,$0.score)})
            games=games.map{f in
                guard let score=finished[f.id] else{return f}
                var row=f;row.status="final";row.score=score;return row
            }
        }
        guard let rows:[Standing]=try? vm.call("Device","projection",[try book.clubs.object(),try games.object()]) else{return []}
        tableCache[sim]=rows;return rows
    }
    var usesOfficialTable:Bool {
        guard official.count==20,let fixtures=book?.fixtures else{return false}
        let played=fixtures.filter{$0.status=="final" && $0.score?.count==2}.count
        return official.compactMap(\.gp).count==20 && official.compactMap(\.gp).reduce(0,+)>=played*2
    }
    func leaderboardSnapshot(_ sim:Bool,stat:String)->PublicLeaderboard? {
        guard let book else{return nil}
        guard sim,!saved.isEmpty else{return book.leaderboards?[stat]}
        let replaced=Set(saved.map(\.id))
        // Published league totals do not identify the scorers in an individual match.
        // Never add a simulated match on top of a snapshot which already counted it.
        let firstOverlap=book.fixtures.filter{replaced.contains($0.id) && $0.status=="final"}.map(\.day).min()
        return [book.leaderboards?[stat],bundledLeaders[stat]].compactMap{$0}
            .filter{board in firstOverlap.map{board.through<$0} ?? true}
            .max{$0.through<$1.through}
    }
    func leaders(_ sim:Bool,stat:String)->[ScoringLeader] {
        let origin=sim ? "sim":"real",lang=language.resolved
        let key=origin+"/"+stat+"/"+lang.rawValue
        if let cached=leaderCache[key]{return cached}
        guard let db,let book else{return []}
        let snapshot=leaderboardSnapshot(sim,stat:stat)
        let replaced=sim ? Set(saved.map(\.id)):Set<String>()
        let actual=book.fixtures.filter{$0.status=="final" && !replaced.contains($0.id)}
        let cutoff=snapshot?.through ?? ""
        var totals=Dictionary(uniqueKeysWithValues:(snapshot?.rows ?? []).map{($0.id,$0)})
        do {
            // A published table is truncated at the last listed rank. Match reports
            // can add unlisted players; overlapping counts from the two sources are not summed.
            let prior=try db.leaders("real",stat:stat,fixtures:actual.filter{$0.day<=cutoff}.map(\.id))
            for row in prior where totals[row.id]==nil{totals[row.id]=row}
            var later=try db.leaders("real",stat:stat,fixtures:actual.filter{$0.day>cutoff}.map(\.id))
            if sim {later += try db.leaders("sim",stat:stat,fixtures:Array(replaced))}
            for var row in later {row.count += totals[row.id]?.count ?? 0;totals[row.id]=row}
        }catch{return []}
        let result=totals.values.sorted{a,b in
            if a.count != b.count {return a.count>b.count}
            let first=a.name(lang),second=b.name(lang)
            return first==second ? a.id<b.id:first<second
        }
        leaderCache[key]=result;return result
    }
    func report(_ sim:Bool,_ id:String?=nil)->[ReportPlayer] {
        if let id,let hit=lastReport,hit.sim==sim,hit.id==id{return hit.rows}
        guard let rows=try? db?.report(sim ? "sim":"real",id) else{return []}
        if let id{lastReport=(sim,id,rows)}
        return rows
    }
    func fixtureReports(_ sim:Bool)->[(fixture:String,row:ReportPlayer)] {
        (try? db?.reportRows(sim ? "sim":"real")) ?? []
    }
    func appearances(_ sim:Bool,_ player:String)->[String:ReportPlayer] {
        if let hit=lastHistory,hit.sim==sim,hit.id==player{return hit.rows}
        guard let rows=try? db?.appearances(sim ? "sim":"real",player:player) else{return [:]}
        lastHistory=(sim,player,rows);return rows
    }
    private func withFinishedSession<T>(_ id:String,_ read:(Runtime)throws->T)throws->T {
        guard let vm,saved.contains(where:{$0.id==id}) else{throw GameError.message("missing")};try load(id)
        defer{if visibleID != id{release(id)}}
        return try read(vm)
    }
    func archived(_ id:String)throws->(LiveGame,[MatchEvent]){
        try withFinishedSession(id){vm in
            (try vm.call("Device","finalView",[id]),try vm.call("Device","log",[id]))
        }
    }
    func replayTimeline(_ id:String)throws->ReplayTimeline {
        try withFinishedSession(id){vm in
            let game:LiveGame=try vm.call("Device","finalView",[id])
            guard game.phase=="final", game.teams.count==2, game.score.count==2 else{throw GameError.message("missing")}
            let log:[MatchEvent]=try vm.call("Device","log",[id])
            let pitch:ReplayPitchArchive?=try? vm.call("Device","replayPitch",[id],as:ReplayPitchArchive.self)
            return ReplayTimeline.simulation(game:game,log:log,pitch:pitch,league:self)
        }
    }
}
struct OpenSyncProgress:Equatable {
    var fraction:Double
    var step:String
}
