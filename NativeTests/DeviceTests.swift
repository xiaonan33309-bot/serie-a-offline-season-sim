import XCTest
import SQLite3
import CryptoKit
import JavaScriptCore
import Combine
import SpriteKit
import SwiftUI
import UIKit
import WebKit
@testable import Touchline

@MainActor private final class RecordingArticleWebView: WKWebView {
    var requests: [URLRequest] = []
    var onLoad: ((URLRequest) -> Void)?

    override func load(_ request: URLRequest) -> WKNavigation? {
        requests.append(request)
        onLoad?(request)
        return nil
    }
}

@MainActor private final class ArticleNavigationProbe: NSObject, WKNavigationDelegate {
    var finished: XCTestExpectation?
    var reader: NewsArticleReader?
    var onDecision: ((URL?, WKNavigationActionPolicy) -> Void)?

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        finished?.fulfill()
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        guard let reader else { decisionHandler(.allow); return }
        reader.webView(webView, decidePolicyFor: action) { policy in
            self.onDecision?(action.request.url, policy)
            decisionHandler(.cancel)
        }
    }
}

final class DeviceTests:XCTestCase {
    func testSeasonTargetFollowsThePowerRankingAndProjectionSetsItsStatus() {
        XCTAssertEqual([1,2,4,5,7,8,10,11,14,15,20].map(SeasonObjective.target(forExpectedPlace:)),[1,4,4,7,7,10,10,14,14,17,17])
        XCTAssertEqual(SeasonObjective(target:4,expected:3,projected:4,projectedPoints:70).status,.onTrack)
        XCTAssertEqual(SeasonObjective(target:4,expected:3,projected:6,projectedPoints:62).status,.close)
        XCTAssertEqual(SeasonObjective(target:17,expected:16,projected:20,projectedPoints:25).status,.behind)
    }

    @MainActor func testSeasonOddsPlayOutTheRestOfTheSeasonOffTheMainThread() async throws {
        let url=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString+".sqlite")
        defer{try? FileManager.default.removeItem(at:url)}
        let store=LeagueStore(databaseURL:url);store.boot()
        let input=try XCTUnwrap(store.seasonOddsInput(for:"INT"))
        let odds=try await Task.detached{try Runtime.seasonOdds(input)}.value
        XCTAssertEqual(odds.clubs.count,20)
        XCTAssertEqual(odds.clubs.reduce(0){$0+$1.top(4)},4,accuracy:1e-6)
        XCTAssertEqual(odds.clubs.reduce(0){$0+$1.relegated},3,accuracy:1e-6)
        let inter=try XCTUnwrap(odds.club("INT"))
        XCTAssertLessThanOrEqual(inter.low,inter.high)
        let chances=odds.chances("INT",top:1)
        XCTAssertEqual(chances.count,3)
        if let win=chances[0],let loss=chances[2] {XCTAssertGreaterThan(win,loss)}
        let key=store.seasonOddsKey(for:"INT"),next=try XCTUnwrap(odds.swing)
        store.saved=[SavedMatch(id:next.fixture,start:1,score:[1,0])]
        XCTAssertNotEqual(store.seasonOddsKey(for:"INT"),key)
    }

    func testLeagueZonesMarkEuropeanAndRelegationPlaces() {
        XCTAssertEqual((1...20).map { LeagueZone(rank: $0) }.map { zone -> String in
            switch zone {
            case .championsLeague?: return "C"
            case .europaLeague?: return "E"
            case .conferenceLeague?: return "K"
            case .relegation?: return "R"
            case nil: return "-"
            }
        }.joined(), "CCCCEK-----------RRR")
    }

    func testFixtureListGroupsAMatchdayByLocalDayAndKickoff() throws {
        let season = try JSONDecoder().decode(Season.self, from: Data(Runtime.resource("season", "json").utf8))
        let round = season.fixtures.filter { $0.round == 1 }
        let groups = SimulationCenter.days(round)
        XCTAssertEqual(groups.flatMap(\.fixtures).map(\.id).sorted(), round.map(\.id).sorted())
        XCTAssertEqual(groups.map(\.day), groups.map(\.day).sorted())
        XCTAssertEqual(Set(groups.map(\.day)).count, groups.count)
        for group in groups {
            let times = group.fixtures.compactMap(\.kickoff)
            XCTAssertEqual(times, times.sorted())
        }
    }

    func testSeasonStatLeadersCountCleanSheetsAndLetSimulationsReplaceRealReports() throws {
        func row(_ id:String,_ role:String,_ stats:[String:Double],started:Bool=true) throws -> ReportPlayer {
            let json:[String:Any]=["id":id,"en":id,"club":"MIL","role":role,"stats":stats,"started":started,"appeared":true]
            return try JSONDecoder().decode(ReportPlayer.self,from:JSONSerialization.data(withJSONObject:json))
        }
        let real=[(fixture:"A",row:try row("gk","GK",["minutes":90,"conceded":0])),
                  (fixture:"B",row:try row("gk","GK",["minutes":90,"conceded":0])),
                  (fixture:"B",row:try row("df","DF",["minutes":90,"yellow":1]))]
        let sim=[(fixture:"B",row:try row("gk","GK",["minutes":90,"conceded":2,"saves":4]))]
        XCTAssertEqual(SeasonStat.leaders(.cleanSheets,simulated:false,sim:[],real:real).first?.value,2)
        // The simulated fixture B replaces its real report.
        XCTAssertEqual(SeasonStat.leaders(.cleanSheets,simulated:true,sim:sim,real:real).first?.value,1)
        XCTAssertEqual(SeasonStat.leaders(.saves,simulated:true,sim:sim,real:real).first?.value,4)
        XCTAssertTrue(SeasonStat.leaders(.yellow,simulated:true,sim:sim,real:real).isEmpty)
        let totals=TeamTotals([try row("a","MF",["passes":40,"completed":30]),try row("b","MF",["passes":10,"completed":10])])
        XCTAssertEqual(totals["passes"],50)
        XCTAssertEqual(totals.passAccuracy ?? 0,80,accuracy:0.001)
        XCTAssertEqual(formationLineRoles("4-2-3-1").map(\.role),["GK","DF","MF","MF","FW"])
        XCTAssertEqual(formationLineRoles("4-2-3-1").map(\.slots),[1,4,2,3,1])
    }

    @MainActor func testAbsenceWithoutReturnDateCoversTheNextMatchAcrossABreak() {
        let made=1_797_874_656.0,day=86_400.0
        func game(_ id:String,_ days:Double,_ status:String="scheduled")->Fixture {
            Fixture(id:id,home:"MIL",away:"ROM",day:"2027-01-02",round:17,status:status,kickoff:made+days*day,score:nil)
        }
        // A match every week: ten days. Next match after the winter break: that match, not the one after.
        XCTAssertEqual(LeagueStore.openAbsenceEnd(made:made,club:"MIL",fixtures:[game("a",5),game("b",12)]),made+10*day)
        let end=LeagueStore.openAbsenceEnd(made:made,club:"MIL",fixtures:[game("old",-2,"final"),game("a",12),game("b",15)])
        XCTAssertTrue(end>made+12*day && end<made+15*day)
        // Another club's match and one too far away change nothing.
        XCTAssertEqual(LeagueStore.openAbsenceEnd(made:made,club:"INT",fixtures:[game("a",12)]),made+10*day)
        XCTAssertEqual(LeagueStore.openAbsenceEnd(made:made,club:"MIL",fixtures:[game("a",30)]),made+10*day)
    }
    func testDraftKeepsItsPreMatchInstructionsAndOlderDraftsStillDecode() throws {
        let old=try JSONDecoder().decode(Draft.self,from:Data(#"{"shape":"4-4-2","ids":[]}"#.utf8))
        XCTAssertNil(old.instructions)
        var draft=Draft();draft.instructions=TeamInstructions();draft.instructions?.mentality=1
        let copy=try JSONDecoder().decode(Draft.self,from:JSONEncoder().encode(draft))
        XCTAssertEqual(copy.instructions?.mentality,1)
    }

    @MainActor func testOpenSyncRunsOnlyOnTheFirstOpenOfEachDay() {
        var calendar=Calendar(identifier:.gregorian);calendar.timeZone=TimeZone(identifier:"Asia/Tokyo")!
        let morning=Date(timeIntervalSince1970:1_797_465_600) // 2026-12-17 09:00 JST
        XCTAssertTrue(LeagueStore.openSyncDue(last:nil,at:morning,calendar:calendar))
        XCTAssertFalse(LeagueStore.openSyncDue(last:morning,at:morning.addingTimeInterval(120),calendar:calendar))
        XCTAssertFalse(LeagueStore.openSyncDue(last:morning,at:morning.addingTimeInterval(13*3600),calendar:calendar))
        XCTAssertTrue(LeagueStore.openSyncDue(last:morning,at:morning.addingTimeInterval(16*3600),calendar:calendar))
        // A clock set back is not trusted to skip the sync.
        XCTAssertTrue(LeagueStore.openSyncDue(last:morning,at:morning.addingTimeInterval(-60),calendar:calendar))
    }

    @MainActor func testStaleSavedLineupIsRepairedInsteadOfBlockingKickoff() throws {
        let raw=Data(try Runtime.resource("season","json").utf8)
        let season=try JSONDecoder().decode(Season.self,from:raw)
        var squad=season.players.filter{$0.club=="MIL" && $0.number != nil}
        for i in squad.indices {squad[i].availability="available";squad[i].seasonAbsence=nil}
        let keepers=squad.filter{$0.role=="GK"},outfield=squad.filter{$0.role != "GK"}
        try XCTSkipIf(keepers.count<2 || outfield.count<14,"seed squad too small")
        var draft=Draft();draft.ids=[keepers[0].id]+outfield.prefix(10).map(\.id)
        draft.bench=[keepers[1].id,outfield[10].id,outfield[11].id]
        let injured=outfield[3].id,left=outfield[11].id
        squad[squad.firstIndex{$0.id==injured}!].availability="out"
        squad.removeAll{$0.id==left}
        var asked:[String?]=[]
        let repaired=LeagueStore.repairedDraft(draft,squad:squad){ids in
            asked=ids
            return ids.map{$0 ?? outfield[12].id}
        }
        XCTAssertNil(asked[4],"the injured starter's slot is left for the engine to fill")
        XCTAssertEqual(repaired.ids[4],outfield[12].id)
        XCTAssertEqual(Array(repaired.ids.prefix(4)),Array(draft.ids.prefix(4)))
        XCTAssertEqual(repaired.bench,[keepers[1].id,outfield[10].id],"a player gone from the squad leaves the bench")
        // An up-to-date lineup is left as it is.
        let fresh=LeagueStore.repairedDraft(repaired,squad:squad){$0}
        XCTAssertEqual(fresh.ids,repaired.ids);XCTAssertEqual(fresh.bench,repaired.bench)
    }

    @MainActor func testSavedLineupNamesEachPlayerWhoCannotPlayAndWhy() throws {
        let raw=Data(try Runtime.resource("season","json").utf8)
        let season=try JSONDecoder().decode(Season.self,from:raw)
        var squad=season.players.filter{$0.club=="MIL" && $0.number != nil}
        for i in squad.indices {squad[i].availability="available";squad[i].seasonAbsence=nil}
        let keepers=squad.filter{$0.role=="GK"},outfield=squad.filter{$0.role != "GK"}
        try XCTSkipIf(keepers.count<2 || outfield.count<14,"seed squad too small")
        var draft=Draft();draft.ids=[keepers[0].id]+outfield.prefix(10).map(\.id)
        draft.bench=[keepers[1].id,outfield[10].id]
        XCTAssertTrue(LeagueStore.lineupIssues(draft,squad:squad,known:season.players).isEmpty)
        let injured=outfield[2].id,banned=outfield[5].id,gone=outfield[10].id
        squad[squad.firstIndex{$0.id==injured}!].availability="out"
        squad[squad.firstIndex{$0.id==banned}!].seasonAbsence="red"
        squad.removeAll{$0.id==gone}
        let issues=LeagueStore.lineupIssues(draft,squad:squad,known:season.players)
        XCTAssertEqual(issues.map(\.id),[injured,banned,gone])
        XCTAssertEqual(issues.map(\.reason),[.injured,.suspended,.left])
        XCTAssertEqual(issues.map(\.starter),[true,true,false])
        XCTAssertNotNil(issues[2].player,"a player who left is still named")
        // The published list marks an injured player as absent; he is not shown as banned.
        var hurt=squad;hurt[hurt.firstIndex{$0.id==banned}!].seasonAbsence="injured"
        XCTAssertEqual(LeagueStore.lineupIssues(draft,squad:hurt,known:season.players).first{$0.id==banned}?.reason,.injured)
        // A kickoff stopped by them names them, not a bare "review your XI".
        let store=LeagueStore()
        let notice=LeagueStore.lineupNotice(issues)
        XCTAssertEqual(NoticeAction.of(notice,retryable:true),.fixLineup)
        XCTAssertFalse(store.message(notice).isEmpty)
    }

    func testEveryNoticeOffersItsNextStep() {
        XCTAssertEqual(NoticeAction.of("coverage",retryable:false),.fixLineup)
        XCTAssertEqual(NoticeAction.of("lineup",retryable:false),.fixLineup)
        XCTAssertEqual(NoticeAction.of("used",retryable:true),.fixtures)
        XCTAssertEqual(NoticeAction.of("access",retryable:true),.settings)
        XCTAssertEqual(NoticeAction.of("connection",retryable:true),.retry)
        XCTAssertEqual(NoticeAction.of("connection",retryable:false),.none)
    }

    @MainActor func testRealReportEventRowsKeepSourceNamesAndAddedTime() throws {
        let raw=Data(try Runtime.resource("season","json").utf8)
        let season=try JSONDecoder().decode(Season.self,from:raw)
        let player=try XCTUnwrap(season.players.first{$0.club=="MIL" && $0.zh != nil})
        let scorer=RealReportEventRow(player:player,sourceName:"Source spelling",language:.zh,minute:45,added:2,detail:"")
        XCTAssertEqual(scorer.displayName,player.name(.zh))
        XCTAssertEqual(scorer.stamp,"45+2′")
        let unlinked=RealReportEventRow(player:nil,sourceName:"D’Ambrosio",language:.ja,minute:63,added:0,detail:"")
        XCTAssertEqual(unlinked.displayName,"D’Ambrosio")
        XCTAssertEqual(unlinked.stamp,"63′")
    }

    @MainActor func testRealReplaySeparatesHalvesAndOnlyScoresReportedGoals() throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".sqlite")
        defer { try? FileManager.default.removeItem(at: url) }
        let store = LeagueStore(databaseURL: url)
        store.boot()
        let fixture = try XCTUnwrap(store.fixture("26-CAG-MIL"))
        let score = try XCTUnwrap(fixture.score)
        let goal = PublicGoal(club: fixture.away, player: "Source scorer", kind: "ownGoal", playerID: nil, minute: 45, added: 6)
        store.book?.publicReports?[fixture.id] = PublicMatchReport(score: score, events: [goal], revision: 1, article: "", officialURL: nil)
        let cards = [(90,4), (46,0), (45,6)].map { minute, added in
            PublicBookingEvent(club: fixture.home, name: "Source defender", type: "yellow", playerID: nil, minute: minute, added: added)
        }
        store.book?.publicBookings?[fixture.id] = PublicBookingReport(score: score, article: "", updated: "", revision: 1, events: cards)
        XCTAssertTrue(store.hasRealReplay(fixture))
        let replay = try XCTUnwrap(store.realReplayTimeline(fixture))
        XCTAssertEqual(replay.entries.map(\.stamp), ["45+6′","45+6′","46′","90+4′"])
        XCTAssertEqual(replay.firstHalfEnd, 51 * 60)
        XCTAssertEqual(replay.entries.map(\.second), [3060, 3060, 3122, 6002])
        XCTAssertEqual(replay.duration, 6002)
        XCTAssertEqual(replay.entries.map(\.scoringSide), [1, nil, nil, nil])
        XCTAssertTrue(replay.entries[0].text.contains("Source scorer"))
        XCTAssertTrue(replay.runningScoreKnown)
        store.book?.publicReports?[fixture.id] = nil
        XCTAssertTrue(store.hasRealReplay(fixture))
        let cardsOnly = try XCTUnwrap(store.realReplayTimeline(fixture))
        XCTAssertFalse(cardsOnly.runningScoreKnown)
        XCTAssertEqual(cardsOnly.finalScore, score)
        store.book?.publicBookings?[fixture.id] = nil
        XCTAssertFalse(store.hasRealReplay(fixture))
        XCTAssertNil(store.realReplayTimeline(fixture))
        let invalidMinute = PublicGoal(club: fixture.home, player: "Source scorer", kind: "goal", playerID: nil, minute: 0, added: nil)
        store.book?.publicReports?[fixture.id] = PublicMatchReport(score: score, events: [invalidMinute], revision: 1, article: "", officialURL: nil)
        XCTAssertFalse(store.hasRealReplay(fixture))
        XCTAssertNil(store.realReplayTimeline(fixture))
        store.book?.publicReports?[fixture.id] = PublicMatchReport(score: [9,9], events: [goal], revision: 1, article: "", officialURL: nil)
        XCTAssertFalse(store.hasRealReplay(fixture))
    }

    @MainActor func testPlayerHistoryMergesOpenEventsAndProviderAppearanceWithoutChangingSimulatedHistory() throws {
        let url=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString+".sqlite")
        defer{try? FileManager.default.removeItem(at:url)}
        let db=try Database(url:url)
        let store=LeagueStore(databaseURL:url)
        store.boot()
        let fixture=try XCTUnwrap(store.fixture("26-CAG-MIL"))
        let goal=try XCTUnwrap(store.publicReport(fixture)?.events.first)
        let scorer=try XCTUnwrap(store.book?.players.first{$0.id==goal.playerID})
        let fromOpen=store.playerMatchHistory(scorer,simulated:false).filter{$0.id==fixture.id}
        XCTAssertEqual(fromOpen.count,1)
        XCTAssertNil(fromOpen.first?.appearance)
        XCTAssertTrue(fromOpen.first?.events.contains{$0.minute==goal.minute} == true)
        let booking=try XCTUnwrap(store.publicBookings(fixture)?.events.first{$0.playerID != nil})
        let booked=try XCTUnwrap(store.book?.players.first{$0.id==booking.playerID})
        let recorded=store.playerMatchHistory(booked,simulated:false).first{$0.id==fixture.id}
        XCTAssertTrue(recorded?.events.contains{$0.minute==booking.minute} == true)

        let providerLine=ReportPlayer(id:scorer.id,en:scorer.en,club:scorer.club,role:scorer.role,
            zh:scorer.zh,ja:scorer.ja,number:scorer.number,stats:["minutes":74])
        try db.realReport(fixture.id,[providerLine])
        store.reportVersion+=1
        let merged=store.playerMatchHistory(scorer,simulated:false).filter{$0.id==fixture.id}
        XCTAssertEqual(merged.count,1)
        XCTAssertEqual(merged.first?.appearance?.stats["minutes"],74)
        XCTAssertEqual(merged.first?.events.count,fromOpen.first?.events.count)
        XCTAssertFalse(store.playerMatchHistory(scorer,simulated:true).contains{$0.id==fixture.id})
    }

    @MainActor func testSeasonUpgradeRestoresBothLeaderboardsAndProjectsEachResultOnce() throws {
        var old=try JSONDecoder().decode(Season.self,from:Data(Runtime.resource("season","json").utf8))
        let fixtureIndex=try XCTUnwrap(old.fixtures.firstIndex{$0.id=="26-LEC-ATA"})
        let fixture=old.fixtures[fixtureIndex]
        old.leaderboards=nil
        old.publicReports=nil
        old.fixtures[fixtureIndex].score=nil;old.fixtures[fixtureIndex].status="scheduled"
        let url=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString+".sqlite")
        defer{try? FileManager.default.removeItem(at:url)}
        let db=try Database(url:url);try db.set("season-v1",old)
        let store=LeagueStore(databaseURL:url);store.boot()
        XCTAssertEqual(store.fixture(fixture.id)?.score,fixture.score)
        let imported=try XCTUnwrap(store.publicReport("26-CAG-MIL"))
        XCTAssertEqual(imported.events.first?.minute,8)
        XCTAssertEqual(imported.events.first?.playerID,"Q18962")
        XCTAssertEqual(imported.sourceURL?.host,"it.wikipedia.org")
        let migrated:Season?=try db.get("season-v1")
        XCTAssertEqual(migrated?.publicReports?["26-CAG-MIL"]?.revision,imported.revision)
        var corrected=try XCTUnwrap(store.fixture("26-CAG-MIL"))
        corrected.score=[1,1]
        XCTAssertNil(store.publicReport(corrected))
        let real=store.standings(false)
        XCTAssertEqual(store.standings(true).map(\.pts),real.map(\.pts))
        XCTAssertTrue(try db.saved().isEmpty)
        XCTAssertEqual(store.leaders(false,stat:"goals").first?.id,"Q24084301")
        XCTAssertFalse(store.leaders(false,stat:"assists").isEmpty)
        XCTAssertEqual(store.leaders(true,stat:"goals").map(\.count),store.leaders(false,stat:"goals").map(\.count))
        let before=try XCTUnwrap(real.first{$0.club==fixture.home})
        store.saved=[SavedMatch(id:fixture.id,start:1,score:[3,0])]
        let projected=try XCTUnwrap(store.standings(true).first{$0.club==fixture.home})
        XCTAssertEqual(projected.gp,before.gp)
        XCTAssertEqual(projected.gf,(before.gf ?? 0)+3-(fixture.score?.first ?? 0))
        XCTAssertEqual(store.standings(false).first{$0.club==fixture.home}?.gf,before.gf)
        XCTAssertNil(store.leaderboardSnapshot(true,stat:"goals"))
        XCTAssertNotNil(store.leaderboardSnapshot(false,stat:"goals"))
    }

    @MainActor func testOpeningTheAppInstallsANewerVerifiedMatchPolicy() async throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".sqlite")
        defer { try? FileManager.default.removeItem(at: url) }
        let bundled = try Runtime().policyVersion
        let good = Data(#"{"format":1,"version":\#(bundled + 1),"requires":1,"engine":{"shotScale":0.6,"foulRate":0.03}}"#.utf8)
        let bad = Data(#"{"format":1,"version":\#(bundled + 2),"requires":1,"engine":{"shotScale":40}}"#.utf8)
        let hex = { (data: Data) in SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined() }
        final class Server { var version = 0; var body = Data(); var published: Data? }
        let server = Server()
        server.version = bundled + 1; server.body = good
        var sources = MatchStartSources()
        sources.policyManifest = { ModelManifest(policy: .init(version: server.version, sha256: hex(server.published ?? server.body), url: URL(string: "https://example.invalid/Models/policy.json")!)) }
        sources.download = { _ in server.body }
        let store = LeagueStore(databaseURL: url, matchSources: sources)
        store.activateForMatchTest()
        await store.checkPolicyUpdate()
        XCTAssertEqual(try Runtime(policy: try Database(url: url).get(LeagueStore.policyKey, as: String.self)).policyVersion, bundled + 1)
        // A policy with an out-of-range parameter is refused and the last good one stays.
        server.version = bundled + 2; server.body = bad
        await store.checkPolicyUpdate()
        XCTAssertEqual(try Runtime(policy: try Database(url: url).get(LeagueStore.policyKey, as: String.self)).policyVersion, bundled + 1)
        // A download that does not match the published hash is refused too.
        server.version = bundled + 3
        server.body = Data(#"{"format":1,"version":\#(bundled + 3),"requires":1,"engine":{"shotScale":0.7}}"#.utf8)
        server.published = good
        await store.checkPolicyUpdate()
        XCTAssertEqual(try Runtime(policy: try Database(url: url).get(LeagueStore.policyKey, as: String.self)).policyVersion, bundled + 1)
        XCTAssertEqual(try Runtime(policy: #"{"format":1}"#).policyVersion, bundled)
    }

    func testNetsMultiplyTheSameInsideAndOutsideJavaScript() throws {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "net", withExtension: "js", subdirectory: "Film"))
        let source = try String(contentsOf: url, encoding: .utf8)
        let work = #"""
        (()=>{let seed=3;const rnd=()=>{seed=(seed*1103515245+12345)%2147483648;return seed/2147483648-.5},letters='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
        const w=(r,c)=>{let bits='';for(let i=0;i<r*c;i++){const v=Math.floor(rnd()*60000)&65535;bits+=(v&255).toString(2).padStart(8,'0')+(v>>8).toString(2).padStart(8,'0')}while(bits.length%6)bits+='0';let data='';for(let i=0;i<bits.length;i+=6)data+=letters[parseInt(bits.slice(i,i+6),2)];return {shape:[r,c],scale:3e-5,data}};
        const net=Net.compile({format:1,inputs:{player:40},outputs:['y'],weights:{a:w(40,32),b:w(1,32),c:w(32,4),q:w(32,16),o:w(16,32)},steps:[{op:'dense',in:'player',w:'a',b:'b',act:'relu',out:'h'},{op:'attend',in:'h',wq:'q',wk:'q',wv:'q',wo:'o',heads:2,out:'t'},{op:'dense',in:'t',w:'c',out:'y'}]});
        const x=Net.value(22,40);x.a.forEach((_,i)=>{x.a[i]=i%7?rnd()*3:0});let out;for(let i=0;i<20;i++)out=net.run({player:x}).y;return (typeof netTimes)+' '+Array.from(out.a).join()})()
        """#
        let results = try [true, false].map { native -> String in
            let js = try XCTUnwrap(JSContext())
            if native { NetMaths.install(js) }
            js.evaluateScript(source)
            let value = js.evaluateScript(work)
            XCTAssertNil(js.exception)
            return try XCTUnwrap(value?.toString())
        }
        XCTAssertTrue(results[0].hasPrefix("function "))
        XCTAssertTrue(results[1].hasPrefix("undefined "))
        XCTAssertEqual(results[0].dropFirst(9), results[1].dropFirst(10))
        XCTAssertFalse(results[0].contains("NaN"))
    }

    @MainActor func testLearnedFilmFilesAreVerifiedStoredAndTakenBack() async throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".sqlite")
        let clean = { try? FileManager.default.removeItem(at: LearnedFilm.folder); UserDefaults.standard.removeObject(forKey: "film.body.json") }
        clean()
        defer { clean(); try? FileManager.default.removeItem(at: url) }
        let hex = { (data: Data) in SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined() }
        final class Server { var version = 1; var body = Data("{}".utf8); var hash: String? }
        let server = Server()
        var sources = MatchStartSources()
        sources.policyManifest = { ModelManifest(film: ["body.json": .init(version: server.version, sha256: server.hash ?? hex(server.body), url: URL(string: "https://example.invalid/Models/film-body-1.json")!)]) }
        sources.download = { _ in server.body }
        let store = LeagueStore(databaseURL: url, matchSources: sources)
        store.activateForMatchTest()
        XCTAssertNil(LearnedFilm.read("body.json"))
        await store.checkPolicyUpdate()
        XCTAssertNil(store.modelUpdateIssue)
        XCTAssertEqual(LearnedFilm.read("body.json"), Data("{}".utf8))
        // Another hash, or more than a film file may have: the last good one stays.
        server.version = 2; server.body = Data("[]".utf8); server.hash = hex(Data())
        await store.checkPolicyUpdate()
        XCTAssertEqual(store.modelUpdateIssue, "body.json 2")
        server.hash = nil; server.body = Data(count: LearnedFilm.files["body.json"]! + 1)
        await store.checkPolicyUpdate()
        XCTAssertEqual(LearnedFilm.read("body.json"), Data("{}".utf8))
        XCTAssertEqual(LearnedFilm.version("body.json"), 1)
        // An empty file goes back to what the app came with.
        server.version = 3; server.body = Data()
        await store.checkPolicyUpdate()
        XCTAssertNil(LearnedFilm.read("body.json"))
        XCTAssertEqual(LearnedFilm.version("body.json"), 3)
        XCTAssertNil(LearnedFilm.read("../secrets"))
    }

    @MainActor func testPlayersCarryTheirRatingAndNewerRatingsAreDownloaded() async throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".sqlite")
        defer { try? FileManager.default.removeItem(at: url) }
        let bundled = try JSONDecoder().decode(PlayerRatingsFile.self, from: Data(Runtime.resource("player-ratings", "json").utf8))
        var newer = bundled.players
        let id = try XCTUnwrap(newer.keys.sorted().first)
        newer[id]?.overall = 99
        let players = try JSONSerialization.data(withJSONObject: ["format": 1, "version": bundled.version + 1,
            "players": try JSONSerialization.jsonObject(with: JSONEncoder().encode(newer))])
        let hash = SHA256.hash(data: players).map { String(format: "%02x", $0) }.joined()
        var sources = MatchStartSources()
        sources.policyManifest = { ModelManifest(players: .init(version: bundled.version + 1, sha256: hash, url: URL(string: "https://example.invalid/Models/player-ratings.json")!)) }
        sources.download = { _ in players }
        let store = LeagueStore(databaseURL: url, matchSources: sources)
        store.activateForMatchTest()
        let rated = try XCTUnwrap(store.book?.players.first { $0.id == id })
        XCTAssertEqual(rated.ratings?.overall, bundled.players[id]?.overall)
        XCTAssertEqual(rated.ratings?.version, bundled.version)
        await store.checkPolicyUpdate()
        XCTAssertEqual(store.book?.players.first { $0.id == id }?.ratings?.overall, 99)
        XCTAssertEqual(store.playerRatings?.version, bundled.version + 1)
    }

    @MainActor func testUseExistingDataStartsAndResumesWithoutAFootballAccount() async throws {
        let season = try JSONDecoder().decode(Season.self, from: Data(Runtime.resource("season", "json").utf8))
        let fixture = try XCTUnwrap(season.fixtures.first { $0.id == "26-JUV-UDI" })
        let reference = Date(timeIntervalSince1970: try XCTUnwrap(fixture.kickoff) - 3_600)
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".sqlite")
        defer { try? FileManager.default.removeItem(at: url) }
        var sources = MatchStartSources()
        sources.token = { nil }
        sources.clock = { reference }
        sources.fixtures = { XCTFail("Using saved data downloaded fixtures"); throw GameError.message("source") }
        sources.calendar = { XCTFail("Using saved data downloaded the calendar"); throw GameError.message("source") }
        sources.manifest = { XCTFail("Using saved data downloaded a roster"); throw GameError.message("source") }
        sources.download = { _ in XCTFail("Using saved data downloaded a data file"); throw GameError.message("source") }
        sources.labels = { _ in XCTFail("Using saved data downloaded names"); throw GameError.message("source") }
        sources.biographies = { _ in XCTFail("Using saved data downloaded player details"); return ([:], [:], [:]) }
        let db = try Database(url: url)
        try db.set("season-v1", season)
        let uptime = MatchClock.continuous
        try db.set("clock", [reference.timeIntervalSince1970, uptime, Date().timeIntervalSince1970 - uptime])
        let store = LeagueStore(databaseURL: url, matchSources: sources)
        store.activateForMatchTest()
        store.clubID = fixture.home
        await store.start(fixture.id, channel: .cached)
        let first = try XCTUnwrap(store.live, store.notice)
        XCTAssertEqual(first.teams.count, 2)
        XCTAssertEqual(first.controlled, 0)
        XCTAssertEqual(try db.drafts().map(\.id), [fixture.id])
        XCTAssertTrue(try db.saved().isEmpty)
        store.leaveGame()
        XCTAssertNotNil(try db.drafts().first?.pausedAt)
        let checkpoint=try XCTUnwrap(db.state(fixture.id))
        let previousClub=UserDefaults.standard.object(forKey:"club")
        defer {
            if let previousClub { UserDefaults.standard.set(previousClub,forKey:"club") }
            else { UserDefaults.standard.removeObject(forKey:"club") }
        }
        let otherClub=try XCTUnwrap(season.clubs.first{$0.id != fixture.home && $0.id != fixture.away})
        store.choose(otherClub.id)
        XCTAssertFalse(store.canControl(first))
        XCTAssertEqual(try db.state(fixture.id),checkpoint)
        store.choose(fixture.home)
        XCTAssertTrue(store.returnableMatches.contains{$0.id==fixture.id})
        await store.openGame(fixture.id, channel: .cached)
        let resumed = try XCTUnwrap(store.live, store.notice)
        XCTAssertGreaterThanOrEqual(resumed.start, first.start)
        XCTAssertLessThanOrEqual(abs(resumed.clock - first.clock), 2)
        XCTAssertEqual(resumed.score, first.score)
        XCTAssertEqual(resumed.teams.map(\.club), first.teams.map(\.club))
        await store.start(fixture.id, channel: .cached)
        XCTAssertEqual(try db.drafts().count, 1)
        XCTAssertTrue(try db.saved().isEmpty)
    }

    @MainActor func testAMatchdayIsPlayedOutInParallelAndEachFixtureOnce() async throws {
        let url=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString+".sqlite")
        defer{try? FileManager.default.removeItem(at:url)}
        let previousClub=UserDefaults.standard.object(forKey:"club")
        defer {
            if let previousClub { UserDefaults.standard.set(previousClub,forKey:"club") }
            else { UserDefaults.standard.removeObject(forKey:"club") }
        }
        let store=LeagueStore(databaseURL:url)
        store.activateForMatchTest()
        // The last round has no kickoff times yet; it can be played all the same.
        let round=try XCTUnwrap(store.book?.fixtures.map(\.round).max())
        let fixtures=(store.book?.fixtures ?? []).filter{$0.round==round}
        store.choose(try XCTUnwrap(fixtures.first).home)
        var most=0
        let watch=Task{while !Task.isCancelled {most=max(most,store.finishing.count);try? await Task.sleep(for:.milliseconds(5))}}
        let began=Date()
        await store.simulateRound(round)
        print("TIMING round",Int(Date().timeIntervalSince(began)*1000))
        watch.cancel()
        XCTAssertGreaterThan(most,1,"more than one match at a time")
        XCTAssertTrue(store.pagesWork,"played in the hidden pages")
        XCTAssertTrue(store.notice.isEmpty,store.notice)
        XCTAssertEqual(Set(store.saved.map(\.id)),Set(fixtures.dropFirst().map(\.id)),"every fixture but the manager's own")
        XCTAssertEqual(store.saved.count,fixtures.count-1)
        XCTAssertTrue(store.returnableMatches.isEmpty)
        XCTAssertNil(store.roundProgress);XCTAssertFalse(store.opening);XCTAssertTrue(store.finishing.isEmpty)
        for f in fixtures.dropFirst() {XCTAssertFalse(try Database(url:url).report("sim",f.id).isEmpty)}
    }
    @MainActor func testAMatchRunsTheSameInAPageAndInTheApp() async throws {
        let season=try JSONDecoder().decode(Season.self,from:Data(Runtime.resource("season","json").utf8))
        let vm=try Runtime(),page=PageFinisher(),app=MatchFinisher()
        defer{page.close()}
        let opening=Date()
        page.prepare(policy:nil,past:[])
        let open=try await page.ready(within:30)
        XCTAssertTrue(open)
        print("TIMING page open",Int(Date().timeIntervalSince(opening)*1000))
        do {
            let code="let a=0;const t=Date.now();for(let i=0;i<3e7;i++)a=(a*31+i)%1000003;return Date.now()-t"
            let js=try XCTUnwrap(JSContext())
            print("TIMING loop app",js.evaluateScript("(function(){"+code+"})()")?.toInt32() ?? -1)
            let web=WKWebView()
            let took=try await web.callAsyncJavaScript(code,arguments:[:],in:nil,contentWorld:.page)
            print("TIMING loop page",took ?? -1)
        }
        for (i,fixture) in season.fixtures.suffix(4).enumerated() {
            let clubs=[fixture.home,fixture.away].compactMap{id in season.clubs.first{$0.id==id}}
            let players=try clubs.map{club in
                try season.players.filter{$0.club==club.id}.map{player->Payload in
                    var values=try XCTUnwrap(player.object() as? Payload)
                    values["availability"]="available";values["statsCovered"]=true
                    return values
                }
            }
            var playable=try XCTUnwrap(fixture.object() as? Payload)
            playable["status"]="scheduled";playable["kickoff"]=100000;playable["score"]=nil
            let state:String=try vm.call("Device","start",[["f":playable,"clubs":try clubs.object(),"players":players,
                "now":99400,"seed":71429+i,"verified":true,"controlled":i%3-1] as Payload])
            let order=FinishOrder(id:fixture.id,state:state,time:99500,policy:nil,past:[],share:#"{"app":"test"}"#)
            var began=Date()
            let fast=try await page.finish(order)
            let pageTime=Date().timeIntervalSince(began)
            began=Date()
            let slow=try await app.finish(order)
            print("TIMING match",i,"page",Int(pageTime*1000),"app",Int(Date().timeIntervalSince(began)*1000),"stored",fast.packed.count,"of",fast.state.utf8.count)
            XCTAssertEqual(fast.phase,"final")
            XCTAssertTrue(fast.state==slow.state,"the same to the last digit")
            XCTAssertEqual(fast.score,slow.score);XCTAssertEqual(fast.check,slow.check);XCTAssertEqual(fast.share,slow.share)
            XCTAssertEqual(fast.report.count,slow.report.count);XCTAssertNotNil(fast.share)
        }
    }
    func testResultsAreStoredCompressedAndOldOnesFollow() throws {
        let url=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString+".sqlite")
        defer {try? FileManager.default.removeItem(at:url)}
        let db=try Database(url:url),note=String(repeating:"Éder Militão 进球 ",count:2000)
        func final(_ id:String)->String {#"{"fixture":"\#(id)","phase":"final","start":12,"elapsed":6500,"score":[1,0],"note":"\#(note)"}"#}
        for id in ["new","old"] {
            try db.reserve(id,at:12,kickoff:100,state:"frozen")
            XCTAssertTrue(try db.finish(id,at:6512,state:final(id),score:[1,0],report:[]))
            XCTAssertEqual(try db.state(id),final(id))
        }
        XCTAssertLessThan(try Database.pack(final("new")).count,final("new").utf8.count/10)
        // As version 1.5.0 and earlier stored it.
        var handle:OpaquePointer?
        XCTAssertEqual(sqlite3_open(url.path,&handle),SQLITE_OK)
        XCTAssertEqual(sqlite3_exec(handle,"UPDATE simulations SET state='\(final("old"))' WHERE fixture='old'",nil,nil,nil),SQLITE_OK)
        sqlite3_close(handle)
        XCTAssertEqual(try db.state("old"),final("old"))
        XCTAssertTrue(try db.packOne())
        XCTAssertFalse(try db.packOne())
        XCTAssertEqual(try db.state("old"),final("old"));XCTAssertEqual(try db.state("new"),final("new"))
        XCTAssertEqual(try db.saved().count,2)
    }
    @MainActor func testFinishingNowLeavesTheMainThreadFreeAndGivesTheSameResult() async throws {
        let season=try JSONDecoder().decode(Season.self,from:Data(Runtime.resource("season","json").utf8))
        let fixture=try XCTUnwrap(season.fixtures.first{$0.id=="26-JUV-UDI"})
        let url=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString+".sqlite")
        defer{try? FileManager.default.removeItem(at:url)}
        let db=try Database(url:url)
        let previousClub=UserDefaults.standard.object(forKey:"club")
        defer {
            if let previousClub { UserDefaults.standard.set(previousClub,forKey:"club") }
            else { UserDefaults.standard.removeObject(forKey:"club") }
        }
        let store=LeagueStore(databaseURL:url)
        let began=Date()
        store.activateForMatchTest();print("TIMING boot",Int(Date().timeIntervalSince(began)*1000))
        for _ in 0..<3 {let b=Date();_=try Runtime();print("TIMING runtime",Int(Date().timeIntervalSince(b)*1000))}
        store.choose(fixture.home)
        let projected=store.projectedTable()
        XCTAssertEqual(projected.count,20)
        await store.start(fixture.id,channel:.cached)
        XCTAssertNotNil(store.live,store.notice)
        // The same match played out by the app's own engine.
        let vm=try Runtime(),state=try XCTUnwrap(db.state(fixture.id)),draft=try XCTUnwrap(db.drafts().first)
        struct Result:Decodable {let phase:String;let score:[Int]}
        let _:String=try vm.call("Device","restore",[state])
        let expected:Result=try vm.call("Device","finishNow",[fixture.id,draft.savedAt+1])
        store.finishNowReporting(fixture.id)
        var turns=0
        let deadline=Date().addingTimeInterval(60)
        while store.saved.isEmpty,store.notice.isEmpty,Date()<deadline {
            try await Task.sleep(for:.milliseconds(5))
            if store.finishing[fixture.id] != nil {
                turns+=1
                // Nothing else moves the match meanwhile.
                store.catchUp(force:true)
                XCTAssertFalse(store.setSpeed(store.matchSpeed))
            }
        }
        XCTAssertTrue(store.notice.isEmpty,store.notice)
        XCTAssertGreaterThan(turns,3,"the main thread was free while the match was played")
        XCTAssertEqual(store.saved.first?.score,expected.score)
        XCTAssertEqual(store.live?.phase,"final")
        XCTAssertFalse(try db.report("sim",fixture.id).isEmpty)
        // A result changes the projected table, which is otherwise kept.
        XCTAssertNotEqual(store.projectedTable(),projected)
        XCTAssertEqual(store.projectedTable().reduce(0){$0+$1.current},projected.reduce(0){$0+$1.current}+(expected.score[0]==expected.score[1] ? 2:3)-(fixture.status=="final" ? (fixture.score?[0]==fixture.score?[1] ? 2:3):0))
        let other=try XCTUnwrap(season.fixtures.first{![$0.home,$0.away].contains(fixture.home) && $0.id != fixture.id})
        await store.start(other.id,quick:true,channel:.cached)
        XCTAssertEqual(try db.saved().count,2,store.notice)
        XCTAssertTrue(store.finishing.isEmpty)
    }
    @MainActor func testEachUpdateChannelUsesOnlyItsSelectedFootballSource() async throws {
        actor Requests {
            var recorded: Set<String> = []
            func record(_ name: String) { recorded.insert(name) }
            func take() -> Set<String> {
                defer { recorded.removeAll() }
                return recorded
            }
        }
        let requests = Requests()
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".sqlite")
        defer { try? FileManager.default.removeItem(at: url) }
        var sources = MatchStartSources()
        sources.token = { nil }
        sources.clock = { Date() }
        sources.fixtures = { await requests.record("openfootball"); throw GameError.message("source") }
        sources.calendar = { await requests.record("calendar"); throw GameError.message("source") }
        sources.assistLeaders = { await requests.record("calendar"); throw GameError.message("source") }
        sources.bookings = { _ in await requests.record("calendar"); throw GameError.message("source") }
        sources.clubMatchReports = { _ in await requests.record("calendar"); throw GameError.message("source") }
        sources.manifest = { await requests.record("roster"); throw GameError.message("roster") }
        sources.labels = { _ in await requests.record("wikidata"); throw GameError.message("source") }
        sources.biographies = { _ in await requests.record("wikidata"); return ([:], [:], [:]) }
        sources.download = { _ in XCTFail("Downloaded a roster without a manifest"); throw GameError.message("source") }
        sources.licensedFixture = { _,_ in XCTFail("Contacted professional source without a token"); throw GameError.message("access") }
        let store = LeagueStore(databaseURL: url, matchSources: sources)
        store.activateForMatchTest()
        store.clubID = ""
        let selections: [(DataUpdateChannel, Set<String>)] = [
            (.cached, []), (.openfootball, ["openfootball"]), (.calendar, ["calendar"]),
            (.roster, ["roster"]), (.wikidata, ["wikidata"]), (.sportmonks, [])
        ]
        for (channel, expected) in selections {
            await store.refresh(channel: channel)
            let downloaded = await requests.take()
            XCTAssertEqual(downloaded, expected, channel.rawValue)
        }
        XCTAssertEqual(store.book?.fixtures.count, 380)
        XCTAssertEqual(store.book?.clubs.count, 20)
    }

    @MainActor func testUpdatedKickoffKeepsTheFixturePlayableAndSpendsOneAttempt() async throws {
        let season = try JSONDecoder().decode(Season.self, from: Data(Runtime.resource("season", "json").utf8))
        let fixture = try XCTUnwrap(season.fixtures.first { $0.id == "26-JUV-UDI" })
        let home = try XCTUnwrap(season.clubs.first { $0.id == fixture.home })
        let away = try XCTUnwrap(season.clubs.first { $0.id == fixture.away })
        let reference = Date(timeIntervalSince1970: try XCTUnwrap(fixture.kickoff) - 1_800)
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".sqlite")
        defer { try? FileManager.default.removeItem(at: url) }
        let db = try Database(url: url)
        try db.set("season-v1", season)
        let uptime = MatchClock.continuous
        try db.set("clock", [reference.timeIntervalSince1970, uptime, Date().timeIntervalSince1970 - uptime])
        var sources = MatchStartSources()
        sources.token = { nil }
        sources.clock = { reference }
        sources.fixtures = {
            ["name":"Italian Serie A 2026/27","matches":[["team1":home.en,"team2":away.en,"date":"2026-12-10","time":"18:00"]]]
        }
        sources.calendar = { XCTFail("Single-channel update called another fixture source"); throw GameError.message("source") }
        sources.manifest = { XCTFail("A fixture update downloaded player data"); throw GameError.message("source") }
        let store = LeagueStore(databaseURL: url, matchSources: sources)
        store.activateForMatchTest()
        store.clubID = fixture.home
        XCTAssertEqual(store.gate(fixture), "open")
        await store.start(fixture.id, channel: .openfootball)
        // Moving the kickoff no longer closes the fixture: it is simulated now, once.
        let rescheduled = try XCTUnwrap(store.fixture(fixture.id))
        XCTAssertNotNil(store.live, store.notice)
        XCTAssertEqual(store.gate(rescheduled), "used")
        store.leaveGame()
        await store.start(fixture.id, channel: .cached)
        XCTAssertEqual(try db.drafts().count, 1)
        XCTAssertTrue(try db.saved().isEmpty)
    }

    @MainActor func testUnavailableOptionalProviderFallsBackToTheSavedOpenRoster() async throws {
        var season = try JSONDecoder().decode(Season.self, from: Data(Runtime.resource("season", "json").utf8))
        let index = try XCTUnwrap(season.fixtures.firstIndex { $0.id == "26-JUV-UDI" })
        season.fixtures[index].providerID = 101
        season.fixtures[index].seasonID = 2026
        season.fixtures[index].homeID = 201
        season.fixtures[index].awayID = 202
        let fixture = season.fixtures[index]
        let reference = Date(timeIntervalSince1970: try XCTUnwrap(fixture.kickoff) - 600)
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".sqlite")
        defer { try? FileManager.default.removeItem(at: url) }
        let db = try Database(url: url)
        try db.set("season-v1", season)
        var sources = MatchStartSources()
        sources.clock = { reference }
        sources.token = { "fixture-test" }
        sources.licensedFixture = { _,_ in throw GameError.message("access") }
        sources.fixtures = { XCTFail("Fallback contacted an unselected source"); throw GameError.message("source") }
        sources.manifest = { XCTFail("Fallback downloaded new squads"); throw GameError.message("source") }
        let store = LeagueStore(databaseURL: url, matchSources: sources)
        store.activateForMatchTest()
        store.clubID = fixture.home
        await store.start(fixture.id, channel: .sportmonks)
        let match = try XCTUnwrap(store.live, store.notice)
        XCTAssertEqual(match.dataMode, "open")
        XCTAssertEqual(match.usedCachedData, true)
        XCTAssertTrue(match.teams.flatMap(\.players).allSatisfy { $0.availability == "unknown" })
        XCTAssertEqual(try db.drafts().count, 1)
    }

    func testLanguageDefaultsOverridesAndUnsupportedSystemLanguage() {
        XCTAssertEqual(Language.preference(stored:nil),.system)
        XCTAssertEqual(Language.preference(stored:"retired-option"),.system)
        XCTAssertEqual(Language.preference(stored:"ja"),.ja)
        XCTAssertEqual(Language.preference(stored:"zh"),.zh)
        XCTAssertEqual(Language.preference(stored:"zh-Hant"),.zhHant)
        for (tag,expected) in [("zh-Hans-CN",Language.zh),("zh_Hant_TW",.zhHant),("zh-Hans-HK",.zh),("zh-Hant-CN",.zhHant),
                               ("zh-TW",.zhHant),("zh-HK",.zhHant),("zh-MO",.zhHant),("zh-SG",.zh),("JA-jp",.ja),("en-SG",.en),("it-IT",.it),("fr-CA",.fr),("de-AT",.de),("es-MX",.es),("pt-BR",.pt),("pt-PT",.pt),("ko-KR",.ko),("ru-RU",.en)] {
            XCTAssertEqual(Language.system.resolve(preferred:[tag]),expected)
            XCTAssertEqual(Language.ja.resolve(preferred:[tag]),.ja)
        }
        XCTAssertEqual(Language.system.resolve(preferred:["ru-RU","zh-HK","en"]),.zhHant)
        XCTAssertEqual(Language.system.resolve(preferred:["ru-RU","it-IT","en"]),.it)
        XCTAssertEqual(Language.system.formattingLocale(preferred:["zh-Hant-JP"],current:Locale(identifier:"zh-Hans-JP")).language.script?.identifier,"Hant")
        XCTAssertEqual(Language.zhHant.text("球员资料","Player details","選手情報"),"球員資料")
        let italian=Locale(identifier:"it_IT")
        XCTAssertEqual(Language.system.formattingLocale(preferred:["it-IT"],current:italian).language.languageCode?.identifier,"it")
        XCTAssertEqual(Language.system.formattingLocale(preferred:["ru-RU"],current:Locale(identifier:"ru_RU")).language.languageCode?.identifier,"en")
        XCTAssertEqual(Language.system.formattingLocale(preferred:["ja-JP"],current:italian).language.languageCode?.identifier,"ja")
        XCTAssertEqual(Language.zh.formattingLocale(preferred:["ja-JP"],current:italian).language.languageCode?.identifier,"zh")
    }

    func testCatalogLanguagesTranslateInterfaceTextAndKeepNames() {
        XCTAssertEqual(Language.fr.text("比赛日","Matchday \(7)","第7節"),"Journée 7")
        XCTAssertEqual(Language.de.text("设置","Settings","設定"),"Einstellungen")
        XCTAssertEqual(Language.ko.text("取消","Cancel","キャンセル"),"취소")
        XCTAssertEqual(Language.it.text("","Rossi sets up Bianchi, who scores with a volley!",""),"Rossi serve Bianchi, che segna (a volley)!")
        XCTAssertEqual(Language.es.text("","Some text the catalog has never seen",""),"Some text the catalog has never seen")
        XCTAssertEqual(PlayerPosition.slot("GK")?.name(.pt),"Goleiro")
        XCTAssertEqual(Language.de.ordinal(3),"3.")
        XCTAssertNil(Language.en.ordinal(3))
    }

    func testPlayerNameAndShirtNumberFollowTheCurrentCommentaryLanguage() throws {
        let decoder=JSONDecoder()
        let multilingual=#"{"id":"p","en":"Luca","zh":"卢卡","ja":"ルカ","number":9,"role":"FW","availability":"available","appeared":true}"#
        let player=try decoder.decode(ActivePlayer.self,from:Data(multilingual.utf8))
        XCTAssertEqual(player.commentaryName(.en),"#9 Luca")
        XCTAssertEqual(player.commentaryName(.zh),"9 号 卢卡")
        XCTAssertEqual(player.commentaryName(.zhHant),"9 號 盧卡")
        XCTAssertEqual(player.commentaryName(.ja),"9番 ルカ")
        let missing=#"{"id":"q","en":"Noah","zh":"   ","role":"FW","availability":"available","appeared":true}"#
        let fallback=try decoder.decode(ActivePlayer.self,from:Data(missing.utf8))
        XCTAssertEqual(fallback.commentaryName(.zh),"Noah")
        XCTAssertEqual(fallback.commentaryName(.ja),"Noah")
        let regional=#"{"id":"q","en":"Lautaro","zh":"劳塔罗","zhHant":"拿達路","role":"FW","availability":"available","appeared":true}"#
        let translated=try decoder.decode(ActivePlayer.self,from:Data(regional.utf8))
        XCTAssertEqual(translated.name(.zh),"劳塔罗")
        XCTAssertEqual(translated.name(.zhHant),"拿達路")
        XCTAssertTrue(translated.matchesName("拿達"))
        XCTAssertTrue(translated.matchesName("勞塔羅"))
        XCTAssertTrue(player.matchesName("盧卡"))
        let oldMixed=#"{"id":"q","en":"Luca","zh":"盧卡","role":"FW","availability":"available","appeared":true}"#
        XCTAssertEqual(try decoder.decode(ActivePlayer.self,from:Data(oldMixed.utf8)).name(.zh),"卢卡")
    }

    func testMainlandMatchNamesResolveInCachedReportsAndCommentary() throws {
        let cached = #"{"id":"Q108200391","en":"Koni De Winter","zh":"干尼.迪雲達","zhHant":"干尼·迪雲達","ja":"コニ・デ・ウィンター","number":5,"role":"DF","availability":"available","appeared":true}"#
        let player = try JSONDecoder().decode(ActivePlayer.self, from: Data(cached.utf8))
        XCTAssertEqual(player.commentaryName(.zh), "5 号 科尼·德温特")
        XCTAssertEqual(player.name(.zhHant), "干尼·迪雲達")
        XCTAssertEqual(player.name(.ja), "コニ・デ・ウィンター")
        XCTAssertEqual(player.name(.en), "Koni De Winter")
        XCTAssertTrue(player.matchesName("德温特"))

        let report = #"{"id":"Q20994068","en":"Pervis Estupiñán","club":"MIL","role":"DF","stats":{}}"#
        let row = try JSONDecoder().decode(ReportPlayer.self, from: Data(report.utf8))
        XCTAssertEqual(row.name(.zh), "佩尔维斯·埃斯图皮尼安")
        XCTAssertEqual(row.name(.ja), "Pervis Estupiñán")
    }

    @MainActor func testSystemChangesInvalidateOnlyAutomaticLanguage() {
        let store=LeagueStore()
        store.language = .system
        var changes=0
        let observation=store.objectWillChange.sink {changes+=1}
        store.refreshSystemLanguage()
        XCTAssertEqual(changes,1)
        store.language = .ja
        let before=changes
        store.refreshSystemLanguage()
        XCTAssertEqual(changes,before)
        XCTAssertEqual(store.language,.ja)
        observation.cancel()
    }

    func testLocalIdentityIsAppScopedAndDoesNotExposeVendorSeed() throws {
        let seed=try XCTUnwrap(UUID(uuidString:"DF75D9AF-A28A-42D4-B414-E6857B961C40"))
        let id=LocalPlayerIdentity.derive(seed:seed,namespace:"sample.app")
        XCTAssertEqual(id.count,64)
        XCTAssertEqual(id,LocalPlayerIdentity.derive(seed:seed,namespace:"sample.app"))
        XCTAssertNotEqual(id,LocalPlayerIdentity.derive(seed:seed,namespace:"another.app"))
        XCTAssertFalse(id.contains(seed.uuidString.lowercased()))
    }

    func testLocalIdentityOnlyCreatesOnceAndReusesConcurrentWinner() throws {
        var persisted:String?
        var seedReads=0
        func generate() -> String { seedReads+=1;return "created" }
        let first=try LocalPlayerIdentity.resolve(read:{persisted},insert:{persisted=$0;return true},makeIdentifier:generate)
        XCTAssertEqual(first,"created")
        XCTAssertEqual(try LocalPlayerIdentity.resolve(read:{persisted},insert:{_ in XCTFail("Replaced persisted identity");return false},makeIdentifier:generate),first)
        XCTAssertEqual(seedReads,1)
        persisted=nil
        let winner=try LocalPlayerIdentity.resolve(read:{persisted},insert:{_ in persisted="winner";return false},makeIdentifier:generate)
        XCTAssertEqual(winner,"winner")
    }

    func testUnavailableIdentityDoesNotMintAReplacement() {
        enum Locked:Error { case unavailable }
        XCTAssertThrowsError(try LocalPlayerIdentity.resolve(read:{throw Locked.unavailable},
            insert:{_ in XCTFail("Tried to insert while locked");return true},
            makeIdentifier:{XCTFail("Read seed while locked");return "unexpected"}))
        XCTAssertThrowsError(try LocalPlayerIdentity.resolve(read:{nil},insert:{_ in throw Locked.unavailable},makeIdentifier:{"unpersisted"}))
    }

    func testExistingDatabaseAssociatesCurrentDeviceWithoutReplacingSaves() throws {
        let directory=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at:directory,withIntermediateDirectories:true)
        defer { try? FileManager.default.removeItem(at:directory) }
        let url=directory.appendingPathComponent("identity.sqlite")
        let db=try Database(url:url)
        try db.set("old-preference","preserved")
        try db.reserve("fixture",at:12,kickoff:100,state:"frozen")
        try db.associateLocalOwner("original-local-id")
        let reopened=try Database(url:url)
        XCTAssertEqual(try reopened.get("local-owner-v1",as:String.self),"original-local-id")
        try reopened.associateLocalOwner("restored-device-id")
        XCTAssertEqual(try reopened.get("local-owner-v1",as:String.self),"restored-device-id")
        XCTAssertEqual(try reopened.get("old-preference",as:String.self),"preserved")
        XCTAssertEqual(try reopened.drafts().map(\.id),["fixture"])
    }

    func testHeaderCommentaryUsesRecordedDeliveryAndBothPlayers() throws {
        let legacy=#"{"id":2,"side":0,"time":360,"half":1,"minute":6,"added":0,"kind":"goal","a":"striker","b":"wing"}"#
        let decoder=JSONDecoder()
        let old=try decoder.decode(MatchEvent.self,from:Data(legacy.utf8))
        XCTAssertNil(old.shotBody)
        XCTAssertNil(old.headerCommentary(shooter:"#9 A",other:"#7 B",language:.en))
        for (kind,zh,en,ja) in [("goal","头球破门","heads in","頭で決めた"),
                               ("miss","顶偏","wide","枠外"),("save","扑出","saves","セーブ")] {
            var object=try XCTUnwrap(JSONSerialization.jsonObject(with:Data(legacy.utf8)) as? [String:Any])
            object["kind"]=kind;object["shotBody"]="head";object["shotOrigin"]="cross"
            let event=try decoder.decode(MatchEvent.self,from:JSONSerialization.data(withJSONObject:object))
            for (language,word) in [(Language.zh,zh),(.en,en),(.ja,ja)] {
                let line=try XCTUnwrap(event.headerCommentary(shooter:"#9 A",other:"#7 B",language:language))
                XCTAssertTrue(line.contains("#9 A") && line.contains(word))
                if kind != "miss"{XCTAssertTrue(line.contains("#7 B"))}
            }
        }
    }
    func testShotReportSeparatesSimulatedValuesAndPreservesPrecision() {
        let stats=["shots":2.0,"headedShots":1.0,"headedGoals":0.0,"shotsAfterCross":1.0,"simXG":0.467]
        let keys=["headedShots","headedGoals","shotsAfterCross","simXG"]
        XCTAssertTrue(keys.allSatisfy(reportStatKeys(stats,simulated:true).contains))
        XCTAssertTrue(Set(keys).isDisjoint(with:reportStatKeys(stats,simulated:false)))
        XCTAssertEqual(reportStatKeys(["goals":1,"saves":0],simulated:false),["goals","saves"])
        XCTAssertTrue(Set(keys).isDisjoint(with:reportStatKeys(["shots":1],simulated:true)))
        XCTAssertEqual(reportStatValue(stats["simXG"],key:"simXG",language:.en),"0.47")
        XCTAssertEqual(reportStatValue(0,key:"simXG",language:.ja),"0.00")
        XCTAssertEqual(reportStatValue(nil,key:"simXG",language:.zh),"—")
    }
    func testPlayerTraitsKeepTheirEvidenceAndLocalizeTheFirstMarkedDifference() throws {
        let old=#"{"attributes":{},"dynamic":{},"style":{},"personality":{"shotSelection":"balanced"}}"#
        var profile=try JSONDecoder().decode(PlayerProfile.self,from:Data(old.utf8))
        XCTAssertNil(profile.traits)
        profile.traits=[
            .init(kind:"shotVolume",direction:"typical",rate:1.1,baseline:1.2,minutes:927),
            .init(kind:"futureMetric",direction:"high",rate:3,baseline:1,minutes:927),
            .init(kind:"dribbleFrequency",direction:"high",rate:3.6,baseline:1.8,minutes:927),
            .init(kind:"longDistribution",direction:"low",rate:1.2,baseline:3.1,minutes:927,referenceSource:"historical")
        ]
        let saved=try JSONDecoder().decode(PlayerProfile.self,from:JSONEncoder().encode(profile))
        XCTAssertEqual(saved.standout(.zh),"过人尝试较多")
        XCTAssertEqual(saved.standout(.en),"More take-on attempts")
        XCTAssertEqual(saved.standout(.ja),"ドリブル突破の試行が多い")
        let long=try XCTUnwrap(saved.traits?.last)
        XCTAssertEqual(long.minutes,927)
        XCTAssertEqual(long.rate,1.2)
        XCTAssertEqual(long.baseline,3.1)
        XCTAssertEqual(long.title(.en),"Fewer long passes attempted")
        XCTAssertEqual(long.referenceLabel(.en,position:"Defender"),"2017/18 Defender reference")
        let league=PlayerProfile.Trait(kind:"chanceCreation",direction:"high",rate:3.1,baseline:1.2,minutes:927,referenceSource:"league")
        XCTAssertEqual(league.referenceLabel(.zh,position:"中场"),"本季中场参考")
        profile.traits=[.init(kind:"shotVolume",direction:"typical",rate:1.1,baseline:1.2,minutes:927)]
        XCTAssertNil(profile.standout(.zh))
    }
    func testFrozenSelectionPlayerAcceptsLegacyAndCurrentIdentity() throws {
        let old=#"{"id":"p","en":"Player","role":"DF","availability":"available","appeared":true}"#
        let legacy=try JSONDecoder().decode(ActivePlayer.self,from:Data(old.utf8))
        XCTAssertNil(legacy.playingTendency);XCTAssertNil(legacy.positions)
        let frame=#"{"id":"p","en":"Player","role":"DF","availability":"available","appeared":true,"playingTendency":{"kind":"crossing","direction":"high"},"positions":[{"id":"test-left","en":"Left-back","zh":"左后卫","ja":"左サイドバック"}]}"#
        let live=try JSONDecoder().decode(ActivePlayer.self,from:Data(frame.utf8))
        XCTAssertEqual(live.playingTendency?.title(.zh),"传中尝试较多")
        XCTAssertEqual(live.positions?.first?.name(.ja),"左サイドバック")
    }
    func testLineupLabelsShowPartialCoverageBesideTheEstimate() throws {
        let json=#"{"score":99,"observedGames":1,"expectedGames":3}"#
        let partial=try JSONDecoder().decode(LineupReadiness.self,from:Data(json.utf8))
        XCTAssertEqual(partial.label(.zh),"体能 99 · 已知 1/3 场")
        XCTAssertEqual(partial.label(.en),"Fitness 99 · 1/3 matches recorded")
        XCTAssertEqual(partial.label(.ja),"体力 99 · 3試合中1試合を記録")
        XCTAssertEqual(LineupReadiness(score:99,observedGames:3,expectedGames:3).label(.zh),"体能 99")
    }
    func testBundledBiographyMatchesTheReportedGoalkeeperByID() throws {
        let biographies=try XCTUnwrap(PlayerBiographies.bundled)
        let goalkeeper=try XCTUnwrap(biographies.byPlayer["Q4201935"])
        XCTAssertEqual(goalkeeper.heightCm,193)
        XCTAssertEqual(goalkeeper.foot,"right")
        XCTAssertEqual(URL(string:try XCTUnwrap(goalkeeper.footSource))?.host,"www.acmilan.com")
        XCTAssertEqual(goalkeeper.birthplace.flatMap{biographies.labels[$0]?.name},"San Felice a Cancello")
        XCTAssertEqual(goalkeeper.citizenships,["Q38"])
        XCTAssertEqual(biographies.labels["Q38"]?.display(.ja),"イタリア")
        XCTAssertNotEqual(biographies.byPlayer["Q110137666"]?.birthplace,goalkeeper.birthplace)
    }

    func testPlayerEvidenceAndUnknownLegacyValuesSurviveDatabaseReopen() throws {
        let url=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString+".sqlite")
        defer {try? FileManager.default.removeItem(at:url)}
        let old=#"{"id":"p","club":"INT","role":"FW","en":"Player","availability":"unknown","stats":{}}"#
        var player=try JSONDecoder().decode(Player.self,from:Data(old.utf8))
        XCTAssertNil(player.profile)
        XCTAssertNil(player.providerNationality)
        XCTAssertNil(player.birthDate)
        XCTAssertNil(player.recentAppearances)
        let italy=PlayerCountry(iso2:"IT",name:"Italy",qid:"Q38",zh:"意大利",ja:"イタリア")
        let france=PlayerCountry(iso2:"FR",name:"France")
        player.countries=CountryEvidence(citizenships:[italy,france],sportCountries:[france])
        player.birthDate="1999-11-30"
        player.wikidataBirthDate=player.birthDate
        player.recentAppearances=[RecordedAppearance(kickoff:10_000,minutes:32,fixtureID:"sm:77")]
        player.recentAppearanceFixtures=2
        player.recentAppearanceScope="clubCache"
        player.profile=PlayerProfile(attributes:.init(passing:72,finishing:nil,ballWinning:nil,goalkeeping:nil),
            dynamic:.init(form:6.8,workload:240),style:.init(shooting:1.4,discipline:nil),
            personality:.init(shotSelection:"balanced",challenges:nil))
        try Database(url:url).set("player",player)
        let stored=try XCTUnwrap(try Database(url:url).get("player",as:Player.self))
        XCTAssertEqual(stored.birthDate,"1999-11-30")
        XCTAssertEqual(stored.recentAppearances?.first?.minutes,32)
        XCTAssertEqual(stored.recentAppearanceFixtures,2)
        XCTAssertEqual(stored.recentAppearanceScope,"clubCache")
        XCTAssertEqual(stored.countries?.citizenships.map(\.iso2),["IT","FR"])
        XCTAssertEqual(stored.countries?.sportCountries.count,1)
        XCTAssertEqual(stored.countries?.citizenships.first?.display(.zh),"意大利")
        XCTAssertEqual(stored.countries?.citizenships.first?.display(.ja),"イタリア")
        XCTAssertEqual(PlayerCountry(iso2:"GB",name:"England").display(.zh),"England")
        XCTAssertEqual(stored.profile?.dynamic.workload,240)
        XCTAssertNil(stored.profile?.attributes.finishing)
        XCTAssertEqual(stored.profile?.personality?.shotSelection,"balanced")
    }
    func testMatchMomentPlaybackIsOrderedAndDoesNotReplayCatchUpOrSplitASecondYellow() {
        func event(_ id:Int,_ kind:String,_ reason:String?=nil)->MatchEvent {
            MatchEvent(id:id,side:1,time:300,half:1,minute:6,added:0,kind:kind,a:"p",b:nil,reason:reason,minimum:nil)
        }
        var cursor=MatchMomentCursor()
        let goal=event(1,"goal"),yellow=event(2,"yellow"),red=event(3,"red","secondYellow")
        XCTAssertFalse(cursor.read([goal]).animated)
        XCTAssertEqual(cursor.read([red,yellow,goal]).events.map(\.kind),["red"])
        XCTAssertTrue(cursor.read([red,yellow,goal]).events.isEmpty)
        let restored=cursor.read([event(100,"sub")])
        XCTAssertFalse(restored.animated);XCTAssertEqual(restored.events.first?.kind,"sub")
        XCTAssertFalse(cursor.read([red],reset:true).animated)
        XCTAssertEqual(MatchMomentCursor.result(score:[0,2],managedSide:1),"win")
        XCTAssertEqual(MatchMomentCursor.result(score:[0,2],managedSide:0),"loss")
        XCTAssertEqual(MatchMomentCursor.result(score:[1,1],managedSide:0),"draw")
        XCTAssertEqual(MatchMomentCursor.result(score:[1,0],managedSide:nil),"full")
    }
    func testFilmsOfGoodDefendingNeedDangerAndTheMovementItself() {
        func won(_ kind:String,_ ownX:Int?,_ move:String?=nil)->MatchEvent {
            MatchEvent(id:1,side:0,time:300,half:1,minute:6,added:0,kind:kind,a:"back",b:"striker",move:move,ownX:ownX)
        }
        XCTAssertEqual(PitchCue(won("tackle",18)),.tackle)
        XCTAssertNil(PitchCue(won("tackle",60)));XCTAssertNil(PitchCue(won("tackle",nil)))
        XCTAssertEqual(PitchCue(won("intercept",6)),.tackle)
        XCTAssertNil(PitchCue(won("intercept",30)));XCTAssertNil(PitchCue(won("intercept",6,"recovery")))
        func move(_ source:String,_ receiver:String,_ metres:Double)->Movement {
            Movement(begin:0,end:3,travel:2,delay:0,from:[],to:[],ballFrom:Point2(x:80,y:30),ballTo:Point2(x:80+metres,y:30),sourceID:source,receiverID:receiver)
        }
        let kits=["FFFFFF","000000"]
        XCTAssertNotNil(FilmClip(event:won("tackle",18),recent:[move("striker","back",7)],kits:kits,build:true))
        XCTAssertNil(FilmClip(event:won("tackle",18),recent:[move("striker","winger",7)],kits:kits,build:true))
        XCTAssertNotNil(FilmClip(event:won("intercept",6),recent:[move("striker","back",15)],kits:kits,build:true))
        XCTAssertNil(FilmClip(event:won("intercept",6),recent:[move("striker","back",40)],kits:kits,build:true))
        // A skill is filmed only while the same man keeps the ball.
        var skill=MatchEvent(id:2,side:0,time:300,half:1,minute:6,added:0,kind:"carry",a:"winger",b:"back",move:"takeOn")
        XCTAssertNil(FilmClip(event:skill,recent:[move("winger","winger",7)],kits:kits,build:true))
        skill.trick="roulette"
        XCTAssertNotNil(FilmClip(event:skill,recent:[move("winger","winger",7)],kits:kits,build:true))
        XCTAssertNil(FilmClip(event:skill,recent:[move("winger","striker",7)],kits:kits,build:true))
    }
    func testInjuryAndImmediateReplacementShareOneGraphicAndKeepBothLogEntries() {
        let kickoff = MatchEvent(id:0,side:0,time:0,half:1,minute:1,added:0,kind:"kickoff",a:"a",b:nil)
        let injury = MatchEvent(id:1,side:0,time:120,half:1,minute:3,added:0,kind:"injury",a:"a",b:nil,reason:"withdrawn")
        let replacement = MatchEvent(id:2,side:0,time:120,half:1,minute:3,added:0,kind:"sub",a:"a",b:"b")
        var cursor = MatchMomentCursor()
        _ = cursor.read([kickoff])
        let log = [replacement, injury, kickoff]
        XCTAssertEqual(cursor.read(log).events.map(\.kind), ["injury"])
        XCTAssertTrue(cursor.read(log).events.isEmpty)
        XCTAssertEqual(log.map(\.kind), ["sub","injury","kickoff"])
        for (language, name) in [(Language.zh,"9 号 卢卡"),(.en,"#9 Luca"),(.ja,"9番 ルカ")] {
            XCTAssertTrue(injury.injuryCommentary(player:name,language:language).contains(name))
        }
    }
    @MainActor func testContinuousBackgroundFinishesAndColdExitPausesWithoutReports() throws {
        let vm=try Runtime()
        var seed=try JSONDecoder().decode(Season.self,from:Data(Runtime.resource("season","json").utf8))
        let utc=Date().timeIntervalSince1970,uptime=MatchClock.continuous,start=utc-9000
        var fixture=seed.fixtures[0]
        fixture.status="scheduled";fixture.kickoff=utc-1200;fixture.score=nil
        seed.fixtures[0]=fixture
        let clubs=try [fixture.home,fixture.away].map{id in try XCTUnwrap(seed.clubs.first{$0.id==id})}
        let squads=clubs.map{club in seed.players.filter{$0.club==club.id}.map{player in
            var p=player;p.statsCovered=true;p.availability="available";return p
        }}
        let input:Payload=["f":try fixture.object(),"clubs":try clubs.object(),"players":try squads.object(),"now":start,"seed":6789,"verified":true,"controlled":0]
        let raw:String=try vm.call("Device","start",[input])
        let _:String=try vm.call("Device","restore",[raw])
        let _:LiveGame=try vm.call("Device","tick",[fixture.id,start+350])
        let checkpoint:String=try vm.call("Device","save",[fixture.id])
        for systemWake in [true,false] {
            let url=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString+".sqlite")
            defer{try? FileManager.default.removeItem(at:url)}
            let db=try Database(url:url)
            var published=seed
            if !systemWake {published.fixtures[0].status="live"}
            try db.set("season-v1",published);try db.set("clock",[utc,uptime,utc-uptime])
            try db.reserve(fixture.id,at:start,kickoff:try XCTUnwrap(fixture.kickoff),state:raw)
            try db.checkpoint(fixture.id,at:start+350,state:checkpoint)
            let store=LeagueStore(databaseURL:url)
            store.boot(systemWake:systemWake);store.pathChanged(true,observed:MatchClock.continuous)
            XCTAssertTrue(store.notice.isEmpty,store.notice)
            // A cold exit pauses the simulation; it can be resumed later, even after the real match.
            XCTAssertEqual(try db.drafts().count,systemWake ? 0:1)
            if !systemWake {XCTAssertNotNil(try db.drafts().first?.pausedAt)}
            XCTAssertEqual(try db.saved().count,systemWake ? 1:0)
            XCTAssertEqual(try db.report("sim",fixture.id).isEmpty,!systemWake)
            store.catchUp(force:true)
            XCTAssertEqual(try db.saved().count,systemWake ? 1:0)
        }
    }
    @MainActor func testBundleAndJavaScriptCore() throws {
        let vm=try Runtime()
        let seed=try JSONDecoder().decode(Season.self,from:Data(Runtime.resource("season","json").utf8))
        XCTAssertEqual(seed.clubs.count,20);XCTAssertEqual(seed.fixtures.count,380)
        let url=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString+".sqlite")
        defer {try? FileManager.default.removeItem(at:url)}
        let store=LeagueStore(databaseURL:url)
        store.boot()
        let thuram=try XCTUnwrap(store.book?.players.first{$0.qid=="Q19903718"})
        XCTAssertEqual(thuram.birthDate,"1997-08-06")
        XCTAssertEqual(thuram.wikidataBirthDate,thuram.birthDate)
        XCTAssertNil(thuram.recentAppearances)
        let bastoni=try XCTUnwrap(store.book?.players.first{$0.en=="Alessandro Bastoni"})
        let pos=try XCTUnwrap(bastoni.positionEvidence?.first{$0.slot=="CB"})
        XCTAssertEqual(pos.name(.zh),"中后卫")
        XCTAssertEqual(pos.name(.ja),"センターバック")
        let stored=try XCTUnwrap(Database(url:url).get("season-v1",as:Season.self))
        let savedBastoni=try XCTUnwrap(stored.players.first{$0.id==bastoni.id})
        XCTAssertEqual(savedBastoni.positionEvidence?.first{$0.slot=="CB"}?.en,"Centre-back")
        let f:Payload=["home":"MIL","away":"INT","status":"scheduled","kickoff":100000.0]
        let early:String=try vm.call("Device","eligible",[f,13600.0,false])
        let after:String=try vm.call("Device","eligible",[f,200000.0,false])
        let used:String=try vm.call("Device","eligible",[f,13600.0,true])
        XCTAssertEqual(early,"open");XCTAssertEqual(after,"open");XCTAssertEqual(used,"used")
        // The dynamic ratings load with the runtime and forecast every fixture.
        XCTAssertEqual(store.outlook?.table.count,20)
        let forecast=try XCTUnwrap(store.forecast("26-INT-VEN"))
        XCTAssertEqual(forecast.probs.reduce(0,+),1,accuracy:0.002)
        XCTAssertGreaterThan(forecast.probs[0],forecast.probs[2])
    }
    @MainActor func testNativeDisplayFrameMergeMatchesFullGameThroughTacticsAndFullTime() throws {
        let vm=try Runtime()
        let seed=try JSONDecoder().decode(Season.self,from:Data(Runtime.resource("season","json").utf8))
        var fixture=seed.fixtures[0]
        fixture.kickoff=100000; fixture.status="scheduled"; fixture.score=nil
        let clubs=try [fixture.home,fixture.away].map{id in try XCTUnwrap(seed.clubs.first{$0.id==id})}
        let squads=clubs.map{club in seed.players.filter{$0.club==club.id}.map{player in
            var p=player; p.statsCovered=true; p.availability="available"; return p
        }}
        let start=99400
        let input:Payload=["f":try fixture.object(),"clubs":try clubs.object(),"players":try squads.object(),
                           "now":start,"seed":71429,"verified":true,"controlled":0]
        let raw:String=try vm.call("Device","start",[input])
        let _:String=try vm.call("Device","restore",[raw])
        let encoder=JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        var state:LiveGame?, cursor=""
        for offset in [0,1,70,71,72,3200,4400,9000] {
            let now=start+offset
            if offset==71 {
                let _:LiveGame=try vm.call("Device","command",[fixture.id,now,0,"shape","3-5-2"])
            }
            if offset==72 {
                let t=try XCTUnwrap(state?.teams.first)
                let outgoing=try XCTUnwrap(t.ids[5])
                let reserve=try XCTUnwrap(t.players.first{t.bench.contains($0.id) && $0.role != "GK"})
                let _:LiveGame=try vm.call("Device","command",[fixture.id,now,0,"sub",[["out":outgoing,"in":reserve.id]]])
            }
            let frame:DisplayFrame=try vm.call("Device","tickChanges",[fixture.id,now,cursor])
            let actual=try frame.applying(to:state,fixture:fixture.id)
            let expected:LiveGame=try vm.call("Device","tick",[fixture.id,now])
            XCTAssertEqual(try encoder.encode(actual),try encoder.encode(expected),"second \(offset)")
            state=actual; cursor=frame.revision
        }
        XCTAssertEqual(state?.phase,"final")
    }
    func testAtomicReservationPersistsAndReportsAreIndependent() throws {
        let url=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString+".sqlite")
        defer {try? FileManager.default.removeItem(at:url)}
        let db=try Database(url:url)
        try db.reserve("fixture",at:12,kickoff:100,state:"frozen");let reopened=try Database(url:url)
        XCTAssertThrowsError(try reopened.reserve("fixture",at:14,kickoff:100,state:"other seed"))
        XCTAssertEqual(try reopened.state("fixture"),"frozen")
        XCTAssertTrue(try reopened.saved().isEmpty)
        let p=ReportPlayer(id:"q",en:"A",club:"MIL",role:"FW",zh:nil,ja:nil,number:9,stats:["goals":2])
        try db.realReport("fixture",[p])
        let final=#"{"fixture":"fixture","phase":"final","start":12,"elapsed":6500,"score":[1,0]}"#
        try db.interrupt("fixture",at:18,state:"minute one")
        XCTAssertFalse(try db.finish("fixture",at:8000,state:final,score:[1,0],report:[p]))
        // A paused simulation can be resumed after the real kickoff.
        try db.resume("fixture",at:150,kickoff:100,state:"resumed")
        XCTAssertEqual(try db.state("fixture"),"resumed")
        XCTAssertFalse(try db.finish("fixture",at:6511,state:final,score:[1,0],report:[p]))
        let simulated=ReportPlayer(id:"q",en:"A",club:"MIL",role:"FW",zh:nil,ja:nil,number:9,stats:["goals":1,"injuries":1,"injuryWithdrawals":1])
        XCTAssertTrue(try db.finish("fixture",at:6512,state:final,score:[1,0],report:[simulated]))
        XCTAssertFalse(try db.finish("fixture",at:8000,state:final,score:[9,9],report:[]))
        XCTAssertEqual(try reopened.report("real","fixture").first?.stats["goals"],2)
        XCTAssertNil(try reopened.report("real","fixture").first?.stats["injuryWithdrawals"])
        XCTAssertEqual(try reopened.report("sim","fixture").first?.stats["goals"],1)
        XCTAssertEqual(try reopened.report("sim","fixture").first?.stats["injuryWithdrawals"],1)
        XCTAssertEqual(try reopened.saved().first?.score,[1,0])
        XCTAssertTrue(try reopened.drafts().isEmpty)
        XCTAssertThrowsError(try reopened.reserve("fixture",at:30,kickoff:100,state:"another seed"))
    }
}

extension DeviceTests {
    @MainActor func testNewsArticleLinksAndPublisherRedirectsStayInTheSameWebView() async throws {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = true
        let web = RecordingArticleWebView(frame: CGRect(x: 0, y: 0, width: 375, height: 812), configuration: configuration)
        let probe = ArticleNavigationProbe()
        let loaded = expectation(description: "Offline article document rendered")
        probe.finished = loaded
        web.navigationDelegate = probe
        let origin = try XCTUnwrap(URL(string: "https://reader.example.invalid/story"))
        web.loadHTMLString("""
            <html><body>
            <a id="story" href="https://reader.example.invalid/related">Related story</a>
            <a id="popup" target="_blank" href="https://publisher.example.invalid/more">New window</a>
            <a id="app" href="touchline-test-app://story/2">Publisher app</a>
            </body></html>
            """, baseURL: origin)
        // Rendering needs a WebKit content process; on a busy CI simulator starting it has
        // taken longer than 15 s (the same tree passed and failed on main on 2026-12-13).
        await fulfillment(of: [loaded], timeout: 60)
        probe.finished = nil
        let originalPage = web.url

        let reader = NewsArticleReader(webView: web)
        XCTAssertTrue(web.navigationDelegate === reader)
        XCTAssertTrue(web.uiDelegate === reader)
        probe.reader = reader
        web.navigationDelegate = probe
        // Observe the real delegate's decisions, but never let WebKit contact a host or launch an app.
        let routes = [
            ("document.getElementById('story').click()", "https://reader.example.invalid/related"),
            ("document.getElementById('popup').click()", "https://publisher.example.invalid/more"),
            ("location.assign('https://publisher.example.invalid/story')", "https://publisher.example.invalid/story")
        ]
        for (script, address) in routes {
            let before = web.requests.count
            let routed = expectation(description: "Loaded \(address) in the existing reader")
            probe.onDecision = { url, policy in
                if url?.absoluteString == address { XCTAssertEqual(policy, .cancel) }
            }
            web.onLoad = { request in
                XCTAssertEqual(request.url?.absoluteString, address)
                routed.fulfill()
            }
            _ = try await web.evaluateJavaScript(script + "; true")
            await fulfillment(of: [routed], timeout: 5)
            XCTAssertEqual(web.requests.count, before + 1)
            web.onLoad = nil
        }

        let before = web.requests.count
        let blocked = expectation(description: "Deep link cancelled inside the reader")
        probe.onDecision = { url, policy in
            if url?.scheme == "touchline-test-app" {
                XCTAssertEqual(policy, .cancel)
                blocked.fulfill()
            }
        }
        _ = try await web.evaluateJavaScript("document.getElementById('app').click(); true")
        await fulfillment(of: [blocked], timeout: 5)
        XCTAssertEqual(web.requests.count, before)
        XCTAssertEqual(web.url, originalPage)

        reader.webViewWebContentProcessDidTerminate(web)
        XCTAssertTrue(reader.failed)
        XCTAssertFalse(reader.loading)
        reader.retry()
        XCTAssertEqual(web.requests.count, before + 1)
        XCTAssertEqual(web.requests.last?.url?.absoluteString, routes.last?.1)
        XCTAssertFalse(reader.failed)
        XCTAssertTrue(reader.loading)
    }

    @MainActor func testClubCalendarUsesRescheduledKickoffBeforeOriginalMatchdayAndUndatedTime() throws {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".sqlite")
        defer { try? FileManager.default.removeItem(at: file) }
        let store = LeagueStore(databaseURL: file)
        store.boot()
        let now = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-12-06T12:00:00Z")).timeIntervalSince1970
        let matches = try XCTUnwrap(store.book?.fixtures.filter { $0.home == "MIL" || $0.away == "MIL" }.sorted { $0.round < $1.round })
        var delayed = matches[0], first = matches[1], dateOnly = matches[2], started = matches[3], finished = matches[4]
        delayed.status = "scheduled"; delayed.kickoff = now + 86_400
        first.status = "scheduled"; first.kickoff = now + 3_600
        dateOnly.status = "unconfirmed"; dateOnly.day = "2026-12-06"; dateOnly.kickoff = nil
        started.status = "scheduled"; started.kickoff = now
        finished.status = "final"; finished.kickoff = now + 600
        var other = try XCTUnwrap(store.book?.fixtures.first { $0.home != "MIL" && $0.away != "MIL" })
        other.status = "scheduled"; other.kickoff = now + 60
        store.book?.fixtures = [delayed, started, dateOnly, other, finished, first]
        XCTAssertEqual(store.upcomingFixtures(for: "MIL", at: now).map(\.id), [first.id, dateOnly.id, delayed.id])
    }

    func testMatchdayFactsCountRecentCompletedGamesFromEachClubsSide() throws {
        let kickoff = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-12-15T12:00:00Z")).timeIntervalSince1970
        func fixture(_ id: String, _ home: String, _ away: String, days: Double, score: [Int]?,
                     status: String = "final") -> Fixture {
            let instant = kickoff + days * 86_400
            return Fixture(id: id, home: home, away: away,
                           day: String(Date(timeIntervalSince1970: instant).ISO8601Format().prefix(10)),
                           round: 14, status: status, kickoff: instant, score: score)
        }
        let target = fixture("target", "MIL", "PAR", days: 0, score: nil, status: "scheduled")
        let records = [
            fixture("excluded-old", "MIL", "ROM", days: -9, score: [9, 0]),
            fixture("1", "MIL", "TOR", days: -5, score: [1, 0]),
            fixture("2", "PAR", "MIL", days: -4, score: [1, 2]),
            fixture("3", "BOL", "MIL", days: -3, score: [1, 3]),
            fixture("4", "MIL", "INT", days: -2, score: [0, 1]),
            fixture("5", "LEC", "PAR", days: -1, score: [3, 0]),
            fixture("6", "MIL", "UDI", days: -0.05, score: [2, 2]),
            fixture("later-today", "MIL", "GEN", days: 0.05, score: [8, 8]),
            fixture("unfinished", "MIL", "PAR", days: -0.02, score: [7, 7], status: "live"),
            target
        ]
        let facts = MatchdayFact.comparison(for: target, fixtures: records, standings: [])
        let scored = try XCTUnwrap(facts.first { $0.id == .goalsFor })
        let conceded = try XCTUnwrap(facts.first { $0.id == .goalsAgainst })
        XCTAssertEqual([scored.home, scored.away, conceded.home, conceded.away], [8, 1, 5, 5])
        XCTAssertEqual([scored.homeGames, scored.awayGames], [5, 2])
        XCTAssertTrue(MatchdayFact.comparison(for: target, fixtures: [], standings: []).isEmpty)
    }

    @MainActor func testTacticsBoardMapsMetresAndNamesDraggedPositions() {
        let size = CGSize(width: 360, height: 440)
        for (x, y) in [(20.0, 10.0), (52.5, 34.0), (88.0, 60.0)] {
            let back = TacticsBoard<EmptyView>.metres(TacticsBoard<EmptyView>.point(x, y, in: size), in: size)
            XCTAssertEqual(back[0], x, accuracy: 0.01)
            XCTAssertEqual(back[1], y, accuracy: 0.01)
        }
        // Dropped outside the playing band, a slot is clamped to it.
        XCTAssertEqual(TacticsBoard<EmptyView>.metres(CGPoint(x: -50, y: 900), in: size), [12, 2])
        XCTAssertEqual(boardPositionCode(BoardSlot(role: "DF", x: 27, y: 34)), "CB")
        XCTAssertEqual(boardPositionCode(BoardSlot(role: "DF", x: 27, y: 8)), "LB")
        XCTAssertEqual(boardPositionCode(BoardSlot(role: "DF", x: 33, y: 62)), "RWB")
        XCTAssertEqual(boardPositionCode(BoardSlot(role: "MF", x: 40, y: 34)), "DM")
        XCTAssertEqual(boardPositionCode(BoardSlot(role: "MF", x: 66, y: 30)), "AM")
        XCTAssertEqual(boardPositionCode(BoardSlot(role: "FW", x: 78, y: 60)), "RW")
        XCTAssertEqual(Set(shapes).count, shapes.count)
        XCTAssertEqual(shapes.count, 21)
    }

    @MainActor func testMatchdayRehearsalUsesLineupSlotsAndHonoursMotionSettings() {
        let shirts: [Int?] = [16, 2, nil, 23, 19, 8, 14, 10, 24, 9, 11]
        let lineup = MatchdayPitchLayout(shape: "4-3-3", numbers: shirts)
        XCTAssertEqual(lineup.slots.map(\.number), shirts)
        XCTAssertEqual(lineup.slots.map(\.index), Array(0..<11))
        XCTAssertGreaterThanOrEqual(lineup.route.count, 2)
        XCTAssertEqual(Set(lineup.route).count, lineup.route.count)
        XCTAssertTrue(lineup.route.allSatisfy { shirts[$0] != nil && $0 != 0 })
        let changed = MatchdayPitchLayout(shape: "3-5-2", numbers: shirts)
        XCTAssertNotEqual(changed.slots.map(\.position), lineup.slots.map(\.position))
        XCTAssertTrue(MatchdayPitchLayout(shape: "4-3-3", numbers: []).route.isEmpty)

        XCTAssertTrue(MatchdayPitchPreview.motionEnabled(visible: true, phase: .active, reduceMotion: false, voiceOver: false))
        XCTAssertFalse(MatchdayPitchPreview.motionEnabled(visible: false, phase: .active, reduceMotion: false, voiceOver: false))
        XCTAssertFalse(MatchdayPitchPreview.motionEnabled(visible: true, phase: .active, reduceMotion: true, voiceOver: false))
        XCTAssertFalse(MatchdayPitchPreview.motionEnabled(visible: true, phase: .active, reduceMotion: false, voiceOver: true))
        for phase in [ScenePhase.inactive, .background] {
            XCTAssertFalse(MatchdayPitchPreview.motionEnabled(visible: true, phase: phase, reduceMotion: false, voiceOver: false))
        }
    }

    @MainActor func testMatchdayRehearsalReceiverRunsBeforeReleaseAndKeepsTheBallAtEachHandoff() throws {
        let field = CGRect(x: 10, y: 7, width: 230, height: 96)
        let layout = MatchdayPitchLayout(shape: "4-3-3", numbers: (1...11).map { Optional($0) })
        let duration = MatchdayPitchLayout.passDuration
        XCTAssertGreaterThan(layout.route.count, 2)
        func distance(_ a: CGPoint, _ b: CGPoint) -> CGFloat { hypot(a.x - b.x, a.y - b.y) }
        for leg in layout.route.indices {
            func frame(_ fraction: Double) -> MatchdayPitchLayout.Frame {
                layout.frame(in: field, radius: 7, at: (Double(leg) + fraction) * duration)
            }
            let start = frame(0), run = frame(0.22)
            let pass = try XCTUnwrap(run.pass)
            XCTAssertGreaterThan(distance(start.positions[pass.toIndex], run.positions[pass.toIndex]), 1)
            XCTAssertEqual(pass.ball, pass.origin)
            let flight = try XCTUnwrap(frame(0.55).pass)
            XCTAssertGreaterThan(distance(flight.ball, pass.origin), 1)
            XCTAssertGreaterThan(distance(flight.ball, pass.destination), 1)

            let before = frame(1 - 0.00001), after = frame(1 + 0.00001)
            let arrived = try XCTUnwrap(before.pass), next = try XCTUnwrap(after.pass)
            XCTAssertEqual(arrived.toIndex, next.fromIndex)
            XCTAssertLessThan(distance(arrived.ball, arrived.destination), 0.01)
            XCTAssertLessThan(distance(arrived.ball, next.ball), 0.01)
            for (previous, following) in zip(before.positions, after.positions) {
                XCTAssertLessThan(distance(previous, following), 0.01)
            }
        }
    }

    @MainActor func testEveryEditableFormationHasItsOwnRehearsalAndSkipsEmptySlots() throws {
        XCTAssertTrue(Set(MatchdayRehearsalPattern.allCases.map(\.rawValue)).isSubset(of: Set(shapes)))
        let shirts = (1...11).map(Optional.some)
        var routes = Set<[Int]>()
        for shape in MatchdayRehearsalPattern.allCases.map(\.rawValue) {
            let layout = MatchdayPitchLayout(shape: shape, numbers: shirts)
            XCTAssertEqual(layout.pattern.rawValue, shape)
            XCTAssertTrue(routes.insert(layout.route).inserted, "Duplicate rehearsal for \(shape)")
            XCTAssertGreaterThan(layout.route.count, 2)

            let duration = MatchdayPitchLayout.passDuration
            let first = try XCTUnwrap(layout.step(at: 0.1 * duration))
            let flight = try XCTUnwrap(layout.step(at: 0.55 * duration))
            let caught = try XCTUnwrap(layout.step(at: 0.9 * duration))
            XCTAssertEqual(first.moment, .support)
            XCTAssertEqual(flight.moment, .passing)
            XCTAssertEqual(caught.moment, .received)
            XCTAssertEqual(first.toIndex, caught.toIndex)
            XCTAssertEqual(layout.step(at: 1.1 * duration)?.fromIndex, caught.toIndex)

            var incomplete = shirts
            incomplete[first.toIndex] = nil
            let adjusted = MatchdayPitchLayout(shape: shape, numbers: incomplete)
            XCTAssertEqual(adjusted.route, layout.route.filter { $0 != first.toIndex })
            for leg in adjusted.route.indices {
                let pass = try XCTUnwrap(adjusted.step(at: (Double(leg) + 0.5) * duration))
                XCTAssertNotNil(incomplete[pass.fromIndex])
                XCTAssertNotNil(incomplete[pass.toIndex])
            }
        }
    }

    @MainActor func testStoreScreenCapturesUseActualMatchViews() async throws {
        let vm = try Runtime()
        var season = try JSONDecoder().decode(Season.self, from: Data(Runtime.resource("season", "json").utf8))
        let index = try XCTUnwrap(season.fixtures.firstIndex { $0.home == "INT" && $0.away == "MIL" })
        var fixture = season.fixtures[index]
        // Assign an exact kickoff to the bundled derby on its own matchday.
        let kickoff = try XCTUnwrap(ISO8601DateFormatter().date(from: fixture.day + "T14:00:00Z")).timeIntervalSince1970
        let start = kickoff - 21_600
        fixture.status = "scheduled"
        fixture.kickoff = kickoff
        fixture.score = nil
        season.fixtures[index] = fixture
        let clubs = try [fixture.home, fixture.away].map { id in try XCTUnwrap(season.clubs.first { $0.id == id }) }
        for i in season.players.indices where [fixture.home, fixture.away].contains(season.players[i].club) {
            // The offline test supplies a complete availability response for these two squads.
            season.players[i].availability = "available"
            season.players[i].statsCovered = true
        }
        let squads = clubs.map { club in season.players.filter { $0.club == club.id } }
        let input: Payload = ["f": try fixture.object(), "clubs": try clubs.object(), "players": try squads.object(),
                              "now": start, "verified": true, "seed": 31337, "controlled": 0]
        let initial: String = try vm.call("Device", "start", [input])
        let _: String = try vm.call("Device", "restore", [initial])
        let live: LiveGame = try vm.call("Device", "tick", [fixture.id, start + 2270])
        XCTAssertEqual(live.phase, "playing")
        XCTAssertGreaterThan(live.motion.to.count, 18)
        XCTAssertFalse(live.events.isEmpty)
        let finish = start + 10_800
        let final: LiveGame = try vm.call("Device", "tick", [fixture.id, finish])
        XCTAssertEqual(final.phase, "final")
        let state: String = try vm.call("Device", "save", [fixture.id])
        let rows: [ReportPlayer] = try vm.call("Device", "report", [fixture.id])
        let player = try XCTUnwrap(rows.filter { $0.club == fixture.home && $0.appeared == true }
            .min { ($0.number ?? 100) < ($1.number ?? 100) })
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".sqlite")
        defer { try? FileManager.default.removeItem(at: url) }
        let db = try Database(url: url)
        try db.set("season-v1", season)
        let uptime = MatchClock.continuous
        try db.set("clock",[start,uptime,Date().timeIntervalSince1970-uptime])
        let beforeKickoff = LeagueStore(databaseURL:url)
        beforeKickoff.boot()
        beforeKickoff.language = .zh
        beforeKickoff.clubID = ""
        let phone = CGSize(width:375,height:812)
        try await captureStoreScreen("Flow-01-Club",view:RootView(),store:beforeKickoff,display:beforeKickoff.display,
                                     viewport:phone, embedsNavigation:false)
        beforeKickoff.clubID = fixture.home
        XCTAssertEqual(beforeKickoff.book?.fixtures.count, 380)
        XCTAssertEqual(beforeKickoff.nextFixture?.id, fixture.id)
        XCTAssertEqual(beforeKickoff.gate(fixture),"open")
        try await captureStoreScreen("Flow-02-Matchday",view:RootView(),store:beforeKickoff,display:beforeKickoff.display,
                                     viewport:phone, embedsNavigation:false, captureMatchdayMotion:true)
        try await captureStoreScreen("Flow-03-Lineup",view:LineupView(club:clubs[0],fixtureID:fixture.id),store:beforeKickoff,display:beforeKickoff.display,viewport:phone)
        try await captureStoreScreen("Flow-04-Kickoff",view:FixtureView(id:fixture.id),store:beforeKickoff,display:beforeKickoff.display,viewport:phone)
        try db.reserve(fixture.id, at: start, kickoff: kickoff, state: initial)
        XCTAssertTrue(try db.finish(fixture.id, at: finish, state: state, score: final.score, report: rows))
        let store = LeagueStore(databaseURL: url)
        store.boot()
        store.clubID = fixture.home
        XCTAssertEqual(store.report(true, fixture.id).count, rows.count)
        let ratings = store.simulatedRatings(fixture.id)
        XCTAssertGreaterThanOrEqual(ratings.count, 20)
        XCTAssertTrue(ratings.values.allSatisfy { (3...10).contains($0) })
        XCTAssertEqual(store.bestRated(fixture, ratings: ratings, rows: store.report(true, fixture.id), simulated: true)?.rating, ratings.values.max())
        let rated = try XCTUnwrap(season.players.first { ratings[$0.id] != nil })
        XCTAssertEqual(store.ratingHistory(rated, simulated: true)[fixture.id], ratings[rated.id])
        store.language = .zh
        let replay = try store.replayTimeline(fixture.id)
        XCTAssertEqual(replay.score(at: 0), [0,0])
        XCTAssertEqual(replay.score(at: Double(replay.duration)), final.score)
        XCTAssertEqual(replay.clock(at: Double(replay.firstHalfEnd)), "HT")
        let secondHalf = Double(replay.firstHalfEnd + ReplayTimeline.interval)
        XCTAssertEqual(replay.pitchTime(at: secondHalf), Double(replay.firstHalfEnd+900))
        guard case .simulation(_, let recorded) = replay.source else { return XCTFail("Expected simulated replay") }
        let pitch = try XCTUnwrap(recorded)
        let segment = pitch.movement(at: live.elapsed)
        XCTAssertEqual(segment.to.map(\.id), live.motion.to.map(\.id))
        XCTAssertEqual(segment.to.map(\.number), live.motion.to.map(\.number))
        XCTAssertEqual(segment.to.map(\.keeper), live.motion.to.map(\.keeper))
        for (a,b) in zip(segment.to,live.motion.to) {
            XCTAssertEqual(a.x,b.x,accuracy:0.051)
            XCTAssertEqual(a.y,b.y,accuracy:0.051)
        }
        XCTAssertEqual(try db.state(fixture.id), state)
        XCTAssertEqual(try db.saved().count, 1)
        XCTAssertThrowsError(try db.reserve(fixture.id, at: start, kickoff: kickoff, state: initial))
        let display = MatchDisplay(capturing: live)
        XCTAssertTrue(rows.contains { ($0.stats["passes"] ?? 0) > 0 })
        try await captureStoreScreen("FixtureSim-375", view: FixtureView(id: fixture.id),
                                     store: store, display: display, viewport: phone)
        try await captureStoreScreen("SimReport-375", view: ReportView(sim: true, id: fixture.id, openedPlayer: player),
                                     store: store, display: display, viewport: phone)
        try await captureStoreScreen("Flow-05-Match",view:MatchRoom(),store:store,display:display,requiresPitch:true,viewport:phone)
        try await captureStoreScreen("Flow-07-Substitution",view:MatchLineupView(fixture:fixture.id),store:store,display:display,viewport:phone)
        try await captureStoreScreen("Flow-08-FullTime",view:MatchRoom(),store:store,display:MatchDisplay(capturing:final),requiresPitch:true,viewport:phone)
        try await captureStoreScreen("MatchReplay-375", view: MatchReplayPlayer(timeline: replay),
                                     store: store, display: display, requiresPitch: true,
                                     viewport: CGSize(width: 375, height: 812))
        try await captureStoreScreen("Formation-375", view: MatchLineupView(fixture: fixture.id),
                                     store: store, display: display, viewport: CGSize(width: 375, height: 812))
        let languages: [(Language, String)] = [(.en, "en-US"), (.zh, "zh-Hans"), (.ja, "ja")]
        for (language, tag) in languages {
            store.language = language
            try await captureStoreScreen("StorePitch-\(tag)", view: MatchRoom(), store: store, display: display,
                                         requiresPitch: true)
            try await captureStoreScreen("StoreLineup-\(tag)", view: LineupView(club: clubs[0]),
                                         store: store, display: display)
            try await captureStoreScreen("StoreReport-\(tag)", view: ReportView(sim: true, id: fixture.id, openedPlayer: player),
                                         store: store, display: display)
        }
    }

    @MainActor func testMatchdayAndPublicMatchReportAtPhoneWidths() async throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".sqlite")
        defer { try? FileManager.default.removeItem(at: url) }
        let database = try Database(url: url)
        let uptime = MatchClock.continuous
        // Keep matchday on December 1 even when CI runs later in the season.
        let decemberFirst = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-12-01T07:30:00Z"))
        try database.set("clock", [decemberFirst.timeIntervalSince1970, uptime, Date().timeIntervalSince1970 - uptime])
        let squad = try JSONDecoder().decode(Season.self, from: Data(Runtime.resource("season", "json").utf8)).players
        var marks: [String: [String: Double]] = ["CAG": [:], "MIL": [:]]
        for club in ["CAG", "MIL"] {
            for (index, player) in squad.filter({ $0.club == club }).prefix(14).enumerated() {
                marks[club]?[player.id] = 5.4 + Double(index) / 5
            }
        }
        let published = MatchRatingsFile(format: 1, version: 1, fixtures: ["26-CAG-MIL": marks])
        try database.set(LeagueStore.matchRatingsKey, String(decoding: JSONEncoder().encode(published), as: UTF8.self))
        let store = LeagueStore(databaseURL: url)
        store.boot()
        store.clubID = "MIL"
        store.language = .zh
        let fixture = try XCTUnwrap(store.book?.fixtures.first { $0.home == "CAG" && $0.away == "MIL" })
        XCTAssertEqual(store.realRatings(fixture)["MIL"]?.count, 14)
        var everyone: [String: Double] = [:]
        for side in marks.values { everyone.merge(side) { a, _ in a } }
        let best = try XCTUnwrap(store.bestRated(fixture, ratings: everyone, rows: [], simulated: false))
        XCTAssertEqual(best.rating, 8, accuracy: 0.001)
        XCTAssertEqual(best.club, "MIL")  // Equal ratings: the winning side.
        XCTAssertEqual(fixture.score, [0, 1])
        XCTAssertEqual(store.nextFixture?.away, "PAR")
        let goal = try XCTUnwrap(store.publicReport(fixture.id)?.events.first)
        XCTAssertEqual(goal.playerID, "Q18962")
        XCTAssertEqual(goal.minute, 8)
        let cards = try XCTUnwrap(store.publicBookings(fixture)?.events)
        XCTAssertEqual(cards.map(\.minute), [12, 58, 90])
        XCTAssertEqual(cards.last?.added, 1)
        let phone = CGSize(width: 375, height: 812)
        let club = try XCTUnwrap(store.club("MIL"))
        let roster = (store.book?.players ?? []).filter { $0.club == club.id }
        XCTAssertGreaterThanOrEqual(roster.count, 11)
        let profile = try XCTUnwrap(roster.first { $0.id == "Q4201935" })
        let realReplay = try XCTUnwrap(store.realReplayTimeline(fixture))
        XCTAssertEqual(realReplay.entries.first?.second, 480)
        try await captureStoreScreen("SeasonSchedule-375", view: RootView(initialTab: .replays),
                                     store: store, display: store.display, viewport: phone, embedsNavigation: false)
        try await captureStoreScreen("FixtureReal-375", view: FixtureView(id: fixture.id),
                                     store: store, display: store.display, viewport: phone)
        try await captureStoreScreen("Roster-375", view: RosterView(club: club),
                                     store: store, display: store.display, viewport: phone)
        try await captureStoreScreen("PlayerProfile-375", view: PlayerView(p: profile),
                                     store: store, display: store.display, viewport: phone)
        try await captureStoreScreen("Settings-375", view: SettingsView(),
                                     store: store, display: store.display, viewport: phone)
        try await captureStoreScreen("RealReplay-375", view: MatchReplayPlayer(timeline: realReplay),
                                     store: store, display: store.display, viewport: phone)
        try await captureStoreScreen("ClubHub-375", view: RootView(initialTab:.club), store: store, display: store.display,
                                     viewport: phone, embedsNavigation: false)
        XCTAssertEqual(store.standings(false).count, store.book?.clubs.count)
        XCTAssertTrue(store.standings(false).contains { ($0.pts ?? 0) > 0 })
        try await captureStoreScreen("SeasonTable-375", view: RootView(initialTab:.season, initialSeasonSection:.tables),
                                     store: store, display: store.display, viewport: phone, embedsNavigation: false)
        try await captureStoreScreen("ReplayLibrary-375", view: RootView(initialTab:.replays), store: store, display: store.display,
                                     viewport: phone, embedsNavigation: false)
        XCTAssertEqual(store.outlook?.table.count, 20)
        try await captureStoreScreen("SeasonPower-375", view: RootView(initialTab:.season, initialSeasonSection:.power),
                                     store: store, display: store.display, viewport: phone, embedsNavigation: false)
        try await captureStoreScreen("Matchday-430", view: Matchday(), store: store, display: store.display,
                                     viewport: CGSize(width: 430, height: 932))
        try await captureStoreScreen("Matchday-375", view: Matchday().dynamicTypeSize(.xxxLarge), store: store, display: store.display,
                                     viewport: CGSize(width: 375, height: 812))
        try await captureStoreScreen("RealReport-CAG-MIL", view: ReportView(sim: false, id: fixture.id), store: store, display: store.display,
                                     viewport: CGSize(width: 430, height: 932))
        store.language = .ja
        try await captureStoreScreen("SeasonTable-JA-AX-375",
                                     view: RootView(initialTab: .season, initialSeasonSection: .tables).dynamicTypeSize(.accessibility1),
                                     store: store, display: store.display, viewport: phone, embedsNavigation: false)
    }

    @MainActor private func captureStoreScreen<Screen: View>(
        _ name: String, view: Screen, store: LeagueStore, display: MatchDisplay, requiresPitch: Bool = false,
        viewport: CGSize? = nil, embedsNavigation: Bool = true, preferences: UserDefaults? = nil,
        captureMatchdayMotion: Bool = false
    ) async throws {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let scene = try XCTUnwrap(scenes.first { $0.activationState == .foregroundActive } ?? scenes.first)
        if captureMatchdayMotion { XCTAssertEqual(scene.activationState, .foregroundActive) }
        let original = scene.windows.first { $0.isKeyWindow }
        let window = UIWindow(windowScene: scene)
        window.frame = scene.coordinateSpace.bounds
        window.windowLevel = UIWindow.Level(rawValue: UIWindow.Level.normal.rawValue + 1)
        let suite = UUID().uuidString
        let defaults = try XCTUnwrap(preferences ?? UserDefaults(suiteName: suite))
        defer { if preferences == nil { defaults.removePersistentDomain(forName: suite) } }
        let content = Group {
            if embedsNavigation { NavigationStack { view } } else { view }
        }
            .environmentObject(store).environmentObject(display)
            .environment(\.locale, store.language.locale)
            .defaultAppStorage(defaults)
            .preferredColorScheme(.light).tint(Ink.green)
            // A UIKit-hosted test window does not inherit the WindowGroup's SwiftUI scene value.
            // Mirror its actual scene for the continuous recording.
            .transformEnvironment(\.scenePhase) { phase in
                guard captureMatchdayMotion else { return }
                switch scene.activationState {
                case .foregroundActive: phase = .active
                case .background: phase = .background
                default: phase = .inactive
                }
            }
        let host = UIHostingController(rootView: content)
        let drawingView: UIView
        if let viewport {
            let container = UIViewController()
            window.rootViewController = container
            container.addChild(host)
            container.view.addSubview(host.view)
            host.view.frame = CGRect(origin: .zero, size: viewport)
            host.didMove(toParent: container)
            drawingView = host.view
        } else {
            window.rootViewController = host
            drawingView = window
        }
        window.makeKeyAndVisible()
        defer { window.isHidden = true; original?.makeKeyAndVisible() }
        window.layoutIfNeeded()
        try await Task.sleep(nanoseconds: 750_000_000)
        window.layoutIfNeeded()
        let format = UIGraphicsImageRendererFormat()
        format.scale = 3
        format.opaque = true
        let pitch = pitchView(in: window)
        let liveTexture: UIImage?
        if requiresPitch {
            let fieldView = try XCTUnwrap(pitch)
            let field = try XCTUnwrap(fieldView.scene as? PitchScene)
            let texture = try XCTUnwrap(fieldView.texture(from: field, crop: CGRect(origin: .zero, size: field.size)))
            liveTexture = UIImage(cgImage: texture.cgImage())
        } else {
            liveTexture = nil
        }
        let image = UIGraphicsImageRenderer(bounds: drawingView.bounds, format: format).image { context in
            drawingView.drawHierarchy(in: drawingView.bounds, afterScreenUpdates: true)
            // UIKit snapshots can omit Metal layers. Composite the same on-screen SpriteKit scene at its actual bounds.
            if let pitch, let liveTexture {
                let bounds = pitch.convert(pitch.bounds, to: window)
                context.cgContext.saveGState()
                UIBezierPath(roundedRect: bounds, cornerRadius: 12).addClip()
                liveTexture.draw(in: bounds)
                context.cgContext.restoreGState()
            }
        }
        let png = try XCTUnwrap(image.pngData())
        if let viewport {
            XCTAssertEqual(image.size.width, viewport.width, accuracy: 0.5)
            XCTAssertEqual(image.size.height, viewport.height, accuracy: 0.5)
            let frames = visibleListRows(in: drawingView)
            if !frames.isEmpty {
                let heights = frames.map(\.height).sorted()
                let median = heights[heights.count / 2]
                let span = frames.reduce(CGRect.null) { $0.union($1) }.height
                print("List geometry \(name): \(frames.count) fully visible rows; median \(Int(median.rounded())) pt; row span \(Int(span.rounded())) / \(Int(viewport.height)) pt")
            }
        }
        let attachment = XCTAttachment(data: png, uniformTypeIdentifier: "public.png")
        attachment.name = name + ".png"
        attachment.lifetime = .keepAlways
        add(attachment)
        if captureMatchdayMotion { try await captureHomeMotion(in: drawingView, window: window) }
    }

    // Record the live SwiftUI hierarchy at 5 fps. Composite each frame immediately
    // so the simulator retains only one temporary frame plus the final contact sheet.
    @MainActor private func captureHomeMotion(in view: UIView, window: UIWindow) async throws {
        XCTAssertTrue(window.isKeyWindow)
        XCTAssertEqual(window.windowScene?.activationState, .foregroundActive)
        print("Home recording: key=\(window.isKeyWindow) active=\(window.windowScene?.activationState == .foregroundActive) reduceMotion=\(UIAccessibility.isReduceMotionEnabled) voiceOver=\(UIAccessibility.isVoiceOverRunning)")
        // At the production four-second cadence this includes two complete passes.
        let columns = 5, rows = 8
        let size = view.bounds.size
        let viewport = view.convert(view.bounds, to: window)
        let windowInViewport = window.bounds.offsetBy(dx: -viewport.minX, dy: -viewport.minY)
        let width = Int(size.width) * columns, height = Int(size.height) * rows
        let canvas = try XCTUnwrap(CGContext(data: nil, width: width, height: height,
                                             bitsPerComponent: 8, bytesPerRow: width * 4,
                                             space: CGColorSpaceCreateDeviceRGB(),
                                             bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue))
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        let renderer = UIGraphicsImageRenderer(size: size, format: format)
        let clock = ContinuousClock()
        let start = clock.now
        for index in 0..<(columns * rows) {
            try await clock.sleep(until: start.advanced(by: .milliseconds(index * 200)))
            try autoreleasepool {
                // Render from the real key window, cropping to the hosting view rather
                // than asking the SwiftUI child for a cached snapshot of its subtree.
                let frame = renderer.image { _ in
                    _ = window.drawHierarchy(in: windowInViewport, afterScreenUpdates: true)
                }
                let x = CGFloat(index % columns) * size.width
                let y = CGFloat(rows - 1 - index / columns) * size.height
                canvas.draw(try XCTUnwrap(frame.cgImage), in: CGRect(origin: CGPoint(x: x, y: y), size: size))
            }
        }
        let contactSheet = UIImage(cgImage: try XCTUnwrap(canvas.makeImage()))
        let clip = XCTAttachment(data: try XCTUnwrap(contactSheet.pngData()), uniformTypeIdentifier: "public.png")
        clip.name = "Home-Motion-Frames.png"
        clip.lifetime = .keepAlways
        add(clip)
    }

    @MainActor private func visibleListRows(in viewport: UIView) -> [CGRect] {
        var longest: [CGRect] = []
        func visit(_ view: UIView, clip: CGRect) {
            guard !view.isHidden, view.alpha > 0.01 else { return }
            let bounds = view.convert(view.bounds, to: viewport)
            let visible = view.clipsToBounds ? clip.intersection(bounds) : clip
            guard !visible.isEmpty else { return }
            if let list = view as? UICollectionView {
                let frames = list.visibleCells.compactMap { cell -> CGRect? in
                    let rect = cell.convert(cell.bounds, to: viewport)
                    guard !cell.isHidden, rect.height > 0, rect.width > viewport.bounds.width / 2,
                          visible.insetBy(dx: -0.5, dy: -0.5).contains(rect) else { return nil }
                    return rect
                }
                if frames.count > longest.count { longest = frames }
            }
            for child in view.subviews { visit(child, clip: visible) }
        }
        visit(viewport, clip: viewport.bounds)
        return longest
    }

    @MainActor private func pitchView(in view: UIView) -> SKView? {
        if let sprite = view as? SKView, sprite.scene is PitchScene { return sprite }
        for child in view.subviews {
            if let found = pitchView(in: child) { return found }
        }
        return nil
    }
}

