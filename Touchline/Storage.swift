import Foundation
import SQLite3
import Security
import CryptoKit

final class Database {
    private var handle: OpaquePointer?
    private let copyBytes = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
    init(url: URL? = nil) throws {
        let target: URL
        if let url { target = url } else {
            let dir = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
            target = dir.appendingPathComponent("touchline.sqlite")
        }
        guard sqlite3_open_v2(target.path, &handle, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX, nil) == SQLITE_OK else { throw GameError.message("database-open") }
        sqlite3_busy_timeout(handle,1500)
        try execute("PRAGMA journal_mode=WAL")
        try execute("PRAGMA foreign_keys=ON")
        try execute("CREATE TABLE IF NOT EXISTS cache (id TEXT PRIMARY KEY, value TEXT NOT NULL)")
        try execute("CREATE TABLE IF NOT EXISTS simulations (fixture TEXT PRIMARY KEY, start REAL NOT NULL, final INTEGER NOT NULL DEFAULT 0, home INTEGER NOT NULL DEFAULT 0, away INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL)")
        try execute("CREATE TABLE IF NOT EXISTS player_reports (origin TEXT NOT NULL, fixture TEXT NOT NULL, player TEXT NOT NULL, club TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(origin,fixture,club,player))")
        try execute("CREATE INDEX IF NOT EXISTS player_reports_by_player ON player_reports(origin,player)")
        try execute("CREATE TABLE IF NOT EXISTS match_drafts (fixture TEXT PRIMARY KEY, start REAL NOT NULL, kickoff REAL NOT NULL, saved_at REAL NOT NULL, paused_at REAL, state TEXT NOT NULL)")
        try execute("CREATE TABLE IF NOT EXISTS abandoned_matches (fixture TEXT PRIMARY KEY)")
        // Version 1 mixed unfinished checkpoints with results. Migrate intact checkpoints once.
        if try !rows("SELECT 1 FROM simulations WHERE final=0 LIMIT 1").isEmpty {
            try transaction {
                try execute("""
                    INSERT OR IGNORE INTO match_drafts(fixture,start,kickoff,saved_at,state)
                    SELECT fixture,start,json_extract(state,'$.realKickoff'),start+json_extract(state,'$.elapsed'),state
                    FROM simulations WHERE final=0 AND CASE WHEN json_valid(state) THEN
                        json_type(state,'$.realKickoff') IN ('integer','real')
                        AND json_type(state,'$.elapsed') IN ('integer','real') END
                    """)
                try execute("DELETE FROM simulations WHERE final=0 AND fixture IN (SELECT fixture FROM match_drafts)")
            }
        }
    }
    deinit { if let handle { sqlite3_close(handle) } }

    // A local database has a single owner. Associate all existing records without
    // rewriting player reports, invalidating fixtures, or resetting the season.
    func associateLocalOwner(_ identifier: String) throws {
        let value = String(decoding:try JSONEncoder().encode(identifier),as:UTF8.self)
        try execute("""
            INSERT INTO cache(id,value) VALUES('local-owner-v1',?)
            ON CONFLICT(id) DO UPDATE SET value=excluded.value WHERE cache.value<>excluded.value
            """,[value])
    }
    private func statement(_ sql: String, _ args: [String]) throws -> OpaquePointer {
        var stmt: OpaquePointer?
        guard sqlite3_prepare_v2(handle,sql,-1,&stmt,nil) == SQLITE_OK, let stmt else { throw GameError.message("database-query") }
        for (n,arg) in args.enumerated() {
            if sqlite3_bind_text(stmt,Int32(n+1),arg,-1,copyBytes) != SQLITE_OK { sqlite3_finalize(stmt); throw GameError.message("database-bind") }
        }
        return stmt
    }
    /// `blob` is the parameter after the texts.
    private func execute(_ sql: String, _ args: [String] = [], blob: Data? = nil) throws {
        let stmt = try statement(sql,args); defer { sqlite3_finalize(stmt) }
        if let blob {
            let bound=blob.withUnsafeBytes{sqlite3_bind_blob(stmt,Int32(args.count+1),$0.baseAddress,Int32($0.count),copyBytes)}
            guard bound==SQLITE_OK else{throw GameError.message("database-bind")}
        }
        var result = sqlite3_step(stmt)
        while result == SQLITE_ROW { result = sqlite3_step(stmt) }
        guard result == SQLITE_DONE else { throw GameError.message(result == SQLITE_CONSTRAINT ? "used" : "database-write") }
    }
    private func rows(_ sql: String, _ args: [String] = []) throws -> [[String]] {
        let stmt = try statement(sql,args); defer { sqlite3_finalize(stmt) }
        var values: [[String]] = []
        while true {
            let result = sqlite3_step(stmt)
            if result == SQLITE_DONE { return values }
            guard result == SQLITE_ROW else { throw GameError.message("database-read") }
            values.append((0..<sqlite3_column_count(stmt)).map { sqlite3_column_text(stmt,$0).map { String(cString:$0) } ?? "" })
        }
    }
    private func transaction(_ work: () throws -> Void) throws {
        try execute("BEGIN IMMEDIATE")
        do { try work(); try execute("COMMIT") } catch { try? execute("ROLLBACK"); throw error }
    }
    func get<T: Decodable>(_ id: String, as: T.Type = T.self) throws -> T? {
        guard let raw = try rows("SELECT value FROM cache WHERE id=?",[id]).first?.first else { return nil }
        return try JSONDecoder().decode(T.self,from:Data(raw.utf8))
    }
    func set<T: Encodable>(_ id: String, _ value: T) throws {
        try execute("INSERT INTO cache(id,value) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value",[id,String(decoding:try JSONEncoder().encode(value),as:UTF8.self)])
    }
    func reserve(_ id: String, at time: Double, kickoff: Double, state: String) throws {
        try execute("INSERT INTO match_drafts(fixture,start,kickoff,saved_at,state) SELECT ?1,?2,?3,?2,?4 WHERE NOT EXISTS(SELECT 1 FROM simulations WHERE fixture=?1) AND NOT EXISTS(SELECT 1 FROM abandoned_matches WHERE fixture=?1)",[id,String(time),String(kickoff),state])
        guard sqlite3_changes(handle)==1 else {throw GameError.message("used")}
    }
    func saved() throws -> [SavedMatch] {
        try rows("SELECT fixture,start,home,away FROM simulations WHERE final=1 ORDER BY start DESC").map { SavedMatch(id:$0[0],start:Double($0[1]) ?? 0,score:[Int($0[2]) ?? 0,Int($0[3]) ?? 0]) }
    }
    func drafts() throws -> [MatchDraft] {
        try rows("SELECT fixture,kickoff,saved_at,paused_at,start FROM match_drafts ORDER BY start DESC").map {
            MatchDraft(id:$0[0],kickoff:Double($0[1]) ?? 0,savedAt:Double($0[2]) ?? 0,pausedAt:Double($0[3]),start:Double($0[4]) ?? 0)
        }
    }
    func state(_ id: String) throws -> String? {
        let stmt=try statement("SELECT state FROM match_drafts WHERE fixture=?1 UNION ALL SELECT state FROM simulations WHERE fixture=?1 AND final=1 LIMIT 1",[id])
        defer{sqlite3_finalize(stmt)}
        let result=sqlite3_step(stmt)
        if result==SQLITE_DONE {return nil}
        guard result==SQLITE_ROW else{throw GameError.message("database-read")}
        guard sqlite3_column_type(stmt,0)==SQLITE_BLOB else{return sqlite3_column_text(stmt,0).map{String(cString:$0)}}
        guard let start=sqlite3_column_blob(stmt,0) else{throw GameError.message("database-read")}
        return try Self.unpack(Data(bytes:start,count:Int(sqlite3_column_bytes(stmt,0))))
    }
    // A finished match is close to a megabyte of text, a whole season hundreds of them, and is read only
    // when its replay is opened: it is stored compressed. Matches under way stay text.
    static func pack(_ state: String) throws -> Data {
        try (Data(state.utf8) as NSData).compressed(using:.lzfse) as Data
    }
    private static func unpack(_ data: Data) throws -> String {
        String(decoding:try (data as NSData).decompressed(using:.lzfse) as Data,as:UTF8.self)
    }
    /// Compresses one result stored as text by an earlier version; false when none is left.
    func packOne() throws -> Bool {
        guard let row=try rows("SELECT fixture,state FROM simulations WHERE final=1 AND typeof(state)='text' LIMIT 1").first else{return false}
        try execute("UPDATE simulations SET state=?2 WHERE fixture=?1 AND typeof(state)='text'",[row[0]],blob:Self.pack(row[1]))
        return true
    }
    @discardableResult func checkpoint(_ id: String, at time: Double, state: String) throws -> Bool {
        try execute("UPDATE match_drafts SET state=?1,saved_at=?2 WHERE fixture=?3 AND paused_at IS NULL AND saved_at<=?2",[state,String(time),id])
        return sqlite3_changes(handle)==1
    }
    func interrupt(_ id: String, at time: Double, state: String) throws {
        try execute("UPDATE match_drafts SET state=?1,saved_at=?2,paused_at=?2 WHERE fixture=?3 AND paused_at IS NULL",[state,String(time),id])
    }
    func resume(_ id: String, at time: Double, kickoff: Double, state: String) throws {
        try execute("UPDATE match_drafts SET state=?1,saved_at=?2,kickoff=?3,paused_at=NULL WHERE fixture=?4 AND paused_at IS NOT NULL",[state,String(time),String(kickoff),id])
        guard sqlite3_changes(handle)==1 else {throw GameError.message("closed")}
    }
    func discard(_ id: String) throws {
        try execute("DELETE FROM match_drafts WHERE fixture=?",[id])
    }
    /// Deletes every simulated result, unfinished simulation and abandoned attempt, with the
    /// simulated player reports. Real reports and the cache stay.
    func resetSimulations() throws {
        try transaction {
            try execute("DELETE FROM simulations")
            try execute("DELETE FROM match_drafts")
            try execute("DELETE FROM abandoned_matches")
            try execute("DELETE FROM player_reports WHERE origin='sim'")
        }
    }
    func abandonedIDs() throws -> Set<String> {
        Set(try rows("SELECT fixture FROM abandoned_matches").map{$0[0]})
    }
    func abandon(_ id:String,at time:Double,state:String) throws {
        try transaction {
            try execute("""
                INSERT OR IGNORE INTO abandoned_matches(fixture)
                SELECT fixture FROM match_drafts WHERE fixture=?1 AND paused_at IS NULL
                    AND json_extract(?2,'$.fixture')=fixture AND json_extract(?2,'$.phase')='abandoned'
                    AND COALESCE(json_extract(?2,'$.endedAt'),json_extract(?2,'$.start')+json_extract(?2,'$.elapsed'))<=CAST(?3 AS REAL)
                """,[id,state,String(time)])
            if sqlite3_changes(handle)==1 {try discard(id)}
        }
    }
    /// Stores a result. `check` holds the facts of the state that must agree with what is stored: the state
    /// itself, or only those facts when the state was compressed on another thread (Device.settle).
    @discardableResult func finish(_ id: String, at time: Double, state: String, score: [Int], report: [ReportPlayer]) throws -> Bool {
        try finish(id,at:time,check:state,packed:Self.pack(state),score:score,report:report)
    }
    @discardableResult func finish(_ id: String, at time: Double, check: String, packed: Data, score: [Int], report: [ReportPlayer]) throws -> Bool {
        guard score.count==2 else{throw GameError.message("coverage")}
        var inserted=false
        try transaction {
            try execute("""
                INSERT INTO simulations(fixture,start,final,home,away,state)
                SELECT fixture,start,1,?1,?2,?6 FROM match_drafts
                WHERE fixture=?4 AND paused_at IS NULL
                    AND json_extract(?3,'$.fixture')=fixture
                    AND json_extract(?3,'$.phase')='final'
                    AND json_extract(?3,'$.score[0]')=CAST(?1 AS INTEGER)
                    AND json_extract(?3,'$.score[1]')=CAST(?2 AS INTEGER)
                    AND COALESCE(json_extract(?3,'$.endedAt'),json_extract(?3,'$.start')+json_extract(?3,'$.elapsed'))<=CAST(?5 AS REAL)
                ON CONFLICT(fixture) DO NOTHING
                """,[String(score[0]),String(score[1]),check,id,String(time)],blob:packed)
            guard sqlite3_changes(handle)==1 else{return}
            try writeReport("sim",id,report)
            try discard(id)
            inserted=true
        }
        return inserted
    }
    private func writeReport(_ origin: String,_ id: String,_ players: [ReportPlayer],replace:Bool=true) throws {
        if replace {try execute("DELETE FROM player_reports WHERE origin=? AND fixture=?",[origin,id])}
        let encoder=JSONEncoder()
        for p in players {
            let json = String(decoding:try encoder.encode(p),as:UTF8.self)
            if replace {
                try execute("INSERT INTO player_reports VALUES(?,?,?,?,?)",[origin,id,p.id,p.club,json])
            }else{
                // A partial provider response can add evidence without erasing another player's line.
                try execute("INSERT INTO player_reports VALUES(?,?,?,?,?) ON CONFLICT(origin,fixture,club,player) DO UPDATE SET value=json_patch(player_reports.value,excluded.value)",[origin,id,p.id,p.club,json])
            }
        }
    }
    func realReport(_ id: String,_ players: [ReportPlayer],complete:Bool=true) throws {
        guard !players.isEmpty else { return }
        try transaction { try writeReport("real",id,players,replace:complete) }
    }
    func report(_ origin: String, _ id: String? = nil) throws -> [ReportPlayer] {
        let sql = "SELECT value FROM player_reports WHERE origin=?" + (id == nil ? "" : " AND fixture=?")
        let decoder=JSONDecoder()
        return try rows(sql,[origin]+(id.map{[$0]} ?? [])).map { try decoder.decode(ReportPlayer.self,from:Data($0[0].utf8)) }
    }
    /// Every stored report row of one origin (optionally of one club) with the fixture it belongs to.
    func reportRows(_ origin: String, club: String? = nil) throws -> [(fixture: String, row: ReportPlayer)] {
        let sql = "SELECT fixture,value FROM player_reports WHERE origin=?" + (club == nil ? "" : " AND club=?")
        let decoder=JSONDecoder()
        return try rows(sql,[origin]+(club.map{[$0]} ?? [])).map {
            (fixture: $0[0], row: try decoder.decode(ReportPlayer.self,from:Data($0[1].utf8)))
        }
    }
    func leaders(_ origin:String,stat:String,fixtures:[String])throws->[ScoringLeader] {
        guard !fixtures.isEmpty,["goals","assists"].contains(stat) else{return []}
        let sql="""
            SELECT player,MAX(json_extract(value,'$.en')),MAX(json_extract(value,'$.zh')),MAX(json_extract(value,'$.ja')),
                   SUM(CAST(json_extract(value,?2) AS INTEGER))
            FROM player_reports WHERE origin=?1 AND fixture IN (SELECT value FROM json_each(?3))
                AND CAST(json_extract(value,?2) AS INTEGER)>0
            GROUP BY player
            """
        let ids=String(decoding:try JSONEncoder().encode(fixtures),as:UTF8.self)
        return try rows(sql,[origin,"$.stats."+stat,ids]).map {
            ScoringLeader(id:$0[0],en:$0[1],zh:$0[2].isEmpty ? nil:$0[2],ja:$0[3].isEmpty ? nil:$0[3],count:Int($0[4]) ?? 0)
        }
    }
    func appearances(_ origin:String,player:String)throws->[String:ReportPlayer] {
        let matches=try rows("SELECT fixture,value FROM player_reports WHERE origin=? AND player=?",[origin,player]),decoder=JSONDecoder()
        return try Dictionary(matches.map{($0[0],try decoder.decode(ReportPlayer.self,from:Data($0[1].utf8)))},uniquingKeysWith:{a,_ in a})
    }
}
enum LocalPlayerIdentity {
    static func derive(seed: UUID, namespace: String) -> String {
        let input = Data((namespace + "/local-player/v1/" + seed.uuidString.lowercased()).utf8)
        return SHA256.hash(data:input).map { String(format:"%02x",$0) }.joined()
    }

    // insert returns false when a concurrent process has already created the
    // item. Only errSecItemNotFound becomes nil in the production read closure.
    static func resolve(read: () throws -> String?, insert: (String) throws -> Bool,
                        makeIdentifier: () -> String) throws -> String {
        if let existing = try read() { return existing }
        let candidate = makeIdentifier()
        if try insert(candidate) { return candidate }
        guard let winner = try read() else { throw GameError.message("local-identity-unavailable") }
        return winner
    }

    static func loadOrCreate(vendorSeed: () -> UUID?) throws -> String {
        guard let namespace = Bundle.main.bundleIdentifier else {
            throw GameError.message("local-identity-unavailable")
        }
        let query: [String:Any] = [kSecClass as String:kSecClassGenericPassword,
                                   kSecAttrService as String:namespace + ".local-identity",
                                   kSecAttrAccount as String:"player-v1",
                                   kSecAttrSynchronizable as String:false]
        return try resolve(read:{
            var request = query
            request[kSecMatchLimit as String] = kSecMatchLimitOne
            request[kSecReturnData as String] = true
            var result: CFTypeRef?
            let status = SecItemCopyMatching(request as CFDictionary,&result)
            if status == errSecItemNotFound { return nil }
            guard status == errSecSuccess, let data = result as? Data, data.count == 64,
                  data.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }),
                  let identifier = String(data:data,encoding:.utf8) else {
                throw GameError.message("local-identity-unavailable")
            }
            return identifier
        },insert:{ id in
            var item = query
            item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
            item[kSecValueData as String] = Data(id.utf8)
            let status = SecItemAdd(item as CFDictionary,nil)
            if status == errSecDuplicateItem { return false }
            guard status == errSecSuccess else { throw GameError.message("local-identity-unavailable") }
            return true
        },makeIdentifier:{ derive(seed:vendorSeed() ?? UUID(),namespace:namespace) })
    }
}

enum Credential {
    private static let query: [String: Any] = [kSecClass as String:kSecClassGenericPassword,kSecAttrService as String:"Touchline.sportmonks",kSecAttrAccount as String:"device"]
    static func read() -> String? {
        var q=query; q[kSecReturnData as String]=true; q[kSecMatchLimit as String]=kSecMatchLimitOne
        var result: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary,&result)==errSecSuccess,let data=result as? Data else{return nil}
        return String(data:data,encoding:.utf8)
    }
    static func write(_ token: String) throws {
        let value = token.trimmingCharacters(in:.whitespacesAndNewlines)
        if value.isEmpty { let code=SecItemDelete(query as CFDictionary); guard code==errSecSuccess || code==errSecItemNotFound else { throw GameError.message("keychain") }; return }
        let attrs: [String:Any] = [kSecValueData as String:Data(value.utf8),kSecAttrAccessible as String:kSecAttrAccessibleWhenUnlockedThisDeviceOnly]
        let result=SecItemUpdate(query as CFDictionary,attrs as CFDictionary)
        if result==errSecItemNotFound { guard SecItemAdd(query.merging(attrs){_,b in b} as CFDictionary,nil)==errSecSuccess else {throw GameError.message("keychain")} }
        else if result != errSecSuccess {throw GameError.message("keychain")}
    }
}

