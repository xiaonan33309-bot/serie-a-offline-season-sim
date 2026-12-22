import SwiftUI

struct ReplayPitchArchive: Decodable {
    let version: Int
    let players: [String]
    let frames: [[Int]]

    func isUsable(in game: LiveGame) -> Bool {
        let ids = Set(game.teams.flatMap { $0.players.map(\.id) })
        guard version == 1, !players.isEmpty, players.allSatisfy(ids.contains),
              frames.first?.first == 0 else { return false }
        var end = 0
        for frame in frames {
            guard frame.count >= 15, (frame.count-10).isMultiple(of: 5),
                  frame[0] == end, frame[1] > frame[0],
                  frame[2] >= 0, frame[3] >= 0 else { return false }
            end = frame[1]
            for k in stride(from: 10, to: frame.count, by: 5) {
                let code = frame[k]
                guard code >= -players.count, code < players.count else { return false }
            }
        }
        return Double(end) == game.elapsed
    }
}

struct ReplayPitch {
    let archive: ReplayPitchArchive
    private let shirts: [String: (side: Int, number: Int)]

    init?(archive: ReplayPitchArchive?, game: LiveGame) {
        guard let archive, archive.isUsable(in: game) else { return nil }
        self.archive = archive
        var shirts: [String: (side: Int, number: Int)] = [:]
        for (side, team) in game.teams.enumerated() {
            for player in team.players { shirts[player.id] = (side, player.number ?? 0) }
        }
        self.shirts = shirts
    }

    func movement(at second: Double) -> Movement {
        let i = lastReplayIndex(archive.frames) { Double($0[0]) <= second } ?? 0
        let frame = archive.frames[i]
        func coordinate(_ offset: Int) -> Double { Double(frame[offset]) / 10 }
        func point(_ offset: Int) -> Point2 { Point2(x: coordinate(offset), y: coordinate(offset+1)) }
        func playerID(_ index: Int) -> String? {
            archive.players.indices.contains(index) ? archive.players[index] : nil
        }
        var from: [Marker] = [], to: [Marker] = []
        for k in stride(from: 10, to: frame.count, by: 5) {
            let code = frame[k], keeper = code < 0
            let id = archive.players[keeper ? -(code+1) : code]
            guard let shirt = shirts[id] else { continue }
            func marker(_ offset: Int) -> Marker {
                Marker(id: id, x: coordinate(offset), y: coordinate(offset+1),
                       side: shirt.side, number: shirt.number, keeper: keeper)
            }
            from.append(marker(k+1))
            to.append(marker(k+3))
        }
        return Movement(begin: Double(frame[0]), end: Double(frame[1]), travel: coordinate(2),
                        delay: coordinate(3), from: from, to: to, ballFrom: point(6), ballTo: point(8),
                        sourceID: playerID(frame[4]), receiverID: playerID(frame[5]))
    }
}

private func lastReplayIndex<T>(_ values: [T], matching: (T) -> Bool) -> Int? {
    var lo = 0, hi = values.count
    while lo < hi {
        let mid = lo + (hi-lo)/2
        if matching(values[mid]) { lo = mid+1 } else { hi = mid }
    }
    return lo == 0 ? nil : lo-1
}

enum ReplaySource {
    case real
    case simulation(LiveGame, ReplayPitch?)
}

struct ReplayEntry {
    let second: Int
    let stamp, text, kind: String
    let scoringSide: Int?
    /// The goal itself, when its film can be shown (simulated matches only).
    var goal: MatchEvent? = nil
}

struct ReplayTimeline {
    let home, away: String
    let finalScore: [Int]
    let firstHalfEnd, duration: Int
    let entries: [ReplayEntry]
    let runningScoreKnown: Bool
    let source: ReplaySource
    let highlights: [Int]
    private let scores: [[Int]]

    // Event timestamps omit the interval; the pitch track includes the actual 15-minute break.
    // Show the interval for two playback seconds, preserving added time in both halves.
    static let interval = 2
    init(home: String, away: String, finalScore: [Int], firstHalfEnd: Int, duration: Int,
         entries: [ReplayEntry], runningScoreKnown: Bool, source: ReplaySource) {
        self.home = home
        self.away = away
        self.finalScore = finalScore
        self.firstHalfEnd = firstHalfEnd
        self.duration = max(1, duration)
        self.source = source
        let sorted = entries.enumerated().sorted {
            ($0.element.second, $0.offset) < ($1.element.second, $1.offset)
        }.map(\.element)
        self.entries = sorted
        var score = [0, 0]
        self.scores = sorted.map { event in
            if let side = event.scoringSide, score.indices.contains(side) { score[side] += 1 }
            return score
        }
        self.runningScoreKnown = runningScoreKnown && score == finalScore
        let keyEvents: Set<String> = ["goal","ownGoal","penalty","penaltyAwarded","red","yellow",
                                      "secondYellow","injury","sub","half","second","full"]
        self.highlights = Array(Set(sorted.filter { keyEvents.contains($0.kind) }.map(\.second))).sorted()
    }

    @MainActor static func simulation(game: LiveGame, log: [MatchEvent], pitch: ReplayPitchArchive?,
                                      league: LeagueStore) -> ReplayTimeline {
        let half = log.first { $0.kind == "half" }?.time ?? 2700
        let full = log.first { $0.kind == "full" }?.time ?? max(half, Int(game.elapsed)-900)
        let language = league.language.resolved
        var playerNames: [String: String] = [:]
        for team in game.teams {
            for player in team.players { playerNames[player.id] = player.commentaryName(language) }
        }
        // Device.log returns newest first. Some events share a timestamp, particularly substitutions.
        let entries = log.sorted { $0.id < $1.id }.map { event in
            let side: Int?
            switch event.kind {
            case "goal": side = event.side
            case "ownGoal": side = 1-event.side
            default: side = nil
            }
            return ReplayEntry(second: event.time + (event.half == 2 ? interval : 0),
                               stamp: event.stamp, text: matchCommentary(event, game, league, playerNames: playerNames),
                               kind: event.kind, scoringSide: side, goal: side == nil ? nil : event)
        }
        let teams = game.teams.map { league.club($0.club)?.name(league.language) ?? $0.club }
        return ReplayTimeline(home: teams[0], away: teams[1], finalScore: game.score,
                              firstHalfEnd: half, duration: full+interval, entries: entries,
                              runningScoreKnown: true, source: .simulation(game, ReplayPitch(archive: pitch, game: game)))
    }

    func eventIndex(at seconds: Double) -> Int? {
        lastReplayIndex(entries) { Double($0.second) <= seconds }
    }
    func score(at seconds: Double) -> [Int]? {
        if seconds >= Double(duration) { return finalScore }
        guard runningScoreKnown else { return nil }
        return eventIndex(at: seconds).map { scores[$0] } ?? [0,0]
    }
    func pitchTime(at seconds: Double) -> Double {
        if seconds < Double(firstHalfEnd) { return seconds }
        if seconds < Double(firstHalfEnd+Self.interval) {
            return Double(firstHalfEnd) + (seconds-Double(firstHalfEnd))*900/Double(Self.interval)
        }
        return seconds + Double(900-Self.interval)
    }
    func clock(at seconds: Double) -> String {
        if seconds >= Double(duration) { return "FT" }
        let t = Int(seconds)
        if t >= firstHalfEnd && t < firstHalfEnd+Self.interval { return "HT" }
        let secondHalf = t >= firstHalfEnd+Self.interval
        let played = secondHalf ? t-firstHalfEnd-Self.interval : t
        let base = secondHalf ? 45 : 0
        if case .real = source {
            return played > 2700 ? "\(base+45)+\((played-2700+59)/60)′" : "\(base+played/60)′"
        }
        if played >= 2700 { return String(format: "%d+%d:%02d", base+45, (played-2700)/60, played%60) }
        return String(format: "%02d:%02d", base+played/60, played%60)
    }
}

struct ReplayLink: View {
    @EnvironmentObject private var league: LeagueStore
    let id: String
    var body: some View {
        NavigationLink { SavedMatchReplay(id: id) } label: {
            Label(league.tr("比赛回放","Match replay","試合リプレイ"), systemImage: "play.rectangle")
                .frame(minHeight:44)
        }
    }
}

struct SavedMatchReplay: View {
    @EnvironmentObject private var league: LeagueStore
    let id: String
    @State private var timeline: ReplayTimeline?
    @State private var failed = false
    var body: some View {
        Group {
            if let timeline {
                MatchReplayPlayer(timeline: timeline)
            } else if failed {
                ContentUnavailableView(league.tr("无法读取比赛存档","Match archive unavailable","試合記録を読み込めません"),
                                       systemImage: "archivebox")
            } else { ProgressView() }
        }
        .task(id: id) {
            do { timeline = try league.replayTimeline(id) }
            catch { failed = true }
        }
    }
}

struct MatchReplayPlayer: View {
    let timeline: ReplayTimeline
    @EnvironmentObject private var league: LeagueStore
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var position = 0.0
    @State private var playing = false
    @State private var speed = 8
    @State private var scrubbing = false
    @State private var opened = false
    @StateObject private var film = FilmStage()

    private var end: Double { Double(timeline.duration) }
    private var active: Bool { playing && !scrubbing && scenePhase == .active && film.clip == nil }
    private var showsPitch: Bool {
        if case .simulation(_,let track) = timeline.source { return track != nil }
        return false
    }
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 10) {
                scoreboard
                if showsPitch { pitch }
                controls
                commentary
                if !showsPitch { pitch }
            }.padding(.horizontal,12).padding(.vertical,8)
        }
        .navigationTitle(league.tr("比赛回放","Match replay","試合リプレイ"))
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            guard !opened else { return }
            opened = true
            if case .real = timeline.source, let first = timeline.entries.first {
                position = Double(first.second)
            }
            playing = !reduceMotion && position < end
            if showsPitch, !reduceMotion { film.prepare() }
        }
        .onDisappear { playing = false }
        .onChange(of: scrubbing) { _, moving in if moving { film.stop() } }
        .onChange(of: scenePhase) { _, phase in if phase != .active { playing = false; film.stop() } }
        .task(id: active) {
            guard active else { return }
            var previous = ProcessInfo.processInfo.systemUptime
            while !Task.isCancelled {
                do { try await Task.sleep(for: .milliseconds(200)) } catch { return }
                guard !Task.isCancelled, active else { return }
                let current = ProcessInfo.processInfo.systemUptime
                let before = position
                position = min(end, position + (current-previous)*Double(speed))
                previous = current
                if position >= end { playing = false; return }
                if showGoal(between: before, and: position) { return }
            }
        }
    }

    private var scoreboard: some View {
        let title:String
        switch timeline.source {
        case .real: title=league.tr("真实比赛","Real match","実際の試合")
        case .simulation: title=league.tr("模拟比赛","Simulation","シミュレーション")
        }
        return MatchScoreboard(home:timeline.home,away:timeline.away,score:timeline.score(at:position),
                               clock:timeline.clock(at:position),state:title)
    }
    @ViewBuilder private var pitch: some View {
        switch timeline.source {
        case .simulation(let final, let track):
            if let track {
                let t = timeline.pitchTime(at: position)
                let frame = replayFrame(final, track: track, at: t)
                PitchView(game: frame, rate: active ? Double(speed) : 0, lookup: { track.movement(at: $0) })
                    .modifier(FilmOverlay(stage: film))
            } else {
                Text(league.tr("这个存档保存了比赛事件，可观看文字回放。","This save contains an event-by-event commentary replay.","このセーブでは記録された実況を再生できます。")).font(.footnote).foregroundStyle(.secondary)
            }
        case .real:
            Text(league.tr("按赛报记录的分钟播放进球和红黄牌。","Goals and cards play at the minutes recorded in the match report.","試合記録の時刻に沿って得点・警告・退場を再生します。")).font(.footnote).foregroundStyle(.secondary)
        }
    }
    /// Two seconds after a goal the replay waits for its film.
    private func showGoal(between before: Double, and now: Double) -> Bool {
        guard speed <= 8, !reduceMotion, case .simulation(let game, let track?) = timeline.source,
              let entry = timeline.entries.first(where: { $0.goal != nil && Double($0.second)+2 > before && Double($0.second)+2 <= now }),
              let goal = entry.goal else { return false }
        // The movement of the shot and those before it.
        var moves: [Movement] = [], time = timeline.pitchTime(at: Double(entry.second))+3
        while moves.count < 6, time >= 0 {
            let movement = track.movement(at: time)
            moves.insert(movement, at: 0)
            time = movement.begin-0.5
        }
        return film.show(goal, kits: game.teams.map(\.kit), build: true, moves: moves)
    }
    private func replayFrame(_ final: LiveGame, track: ReplayPitch, at t: Double) -> LiveGame {
        var frame = final
        frame.elapsed = t
        frame.motion = track.movement(at: t)
        frame.phase = position >= end ? "final" : "playing"
        frame.score = timeline.score(at: position) ?? [0,0]
        return frame
    }
    private var controls: some View {
        VStack(spacing: 0) {
            Slider(value: $position, in: 0...end, onEditingChanged: { scrubbing = $0 })
                .frame(minHeight:44)
                .accessibilityLabel(league.tr("回放进度","Replay position","再生位置"))
                .accessibilityValue(timeline.clock(at: position))
            HStack(spacing:4) {
                let prev = timeline.highlights.last { Double($0) < position }
                let next = timeline.highlights.first { Double($0) > position }
                Button { position = Double(prev ?? 0) } label: { Image(systemName: "backward.end.fill").frame(minWidth: 44, minHeight: 44) }
                    .disabled(position <= 0).accessibilityLabel(league.tr("上个关键事件","Previous highlight","前の見どころ"))
                Button {
                    if position >= end { position = 0 }
                    playing.toggle()
                } label: { Image(systemName: playing ? "pause.fill" : "play.fill").frame(minWidth: 44, minHeight: 44) }
                .accessibilityLabel(playing ? league.tr("暂停","Pause","一時停止") : league.tr("播放","Play","再生"))
                Button { position = Double(next ?? timeline.duration) } label: { Image(systemName: "forward.end.fill").frame(minWidth: 44, minHeight: 44) }
                    .disabled(position >= end).accessibilityLabel(league.tr("下个关键事件","Next highlight","次の見どころ"))
                Spacer()
                Picker(league.tr("播放速度","Playback speed","再生速度"), selection: $speed) {
                    ForEach([1,4,8,32], id: \.self) { Text("\($0)×").tag($0) }
                }.pickerStyle(.menu).frame(minWidth:44,minHeight:44)
            }
        }.tint(Ink.green)
    }
    private var commentary: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(league.tr("文字解说","Commentary","実況")).font(.headline)
            if let last = timeline.eventIndex(at: position) {
                ForEach(Array((max(0,last-5)...last).reversed()), id: \.self) { i in
                    let event = timeline.entries[i]
                    HStack(alignment: .firstTextBaseline, spacing: 12) {
                        Text(event.stamp).font(.caption.bold().monospacedDigit()).foregroundStyle(Ink.green)
                        Text(event.text).font(.subheadline)
                    }.accessibilityElement(children: .combine)
                }
            } else {
                Text(league.tr("等待首个已记录事件","Waiting for the first recorded event","最初の記録を待っています")).font(.subheadline).foregroundStyle(.secondary)
            }
        }
    }
}
