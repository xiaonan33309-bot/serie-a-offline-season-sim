import Foundation
import JavaScriptCore
import UIKit
import WebKit

@MainActor
final class Runtime {
    private let context: JSContext
    /// Version of the match decision policy in use: the bundled one, or a newer one
    /// downloaded by LeagueStore.checkPolicyUpdate().
    private(set) var policyVersion = 0
    private let decoder = JSONDecoder()
    init(policy: String? = nil,past: [String] = []) throws {
        guard let js = JSContext() else { throw GameError.message("javascript") }
        context = js
        NetMaths.install(js)
        js.evaluateScript(try Self.netRunner())
        try check()
        for file in ["feeds", "engine", "device", "ratings"] {
            js.evaluateScript(try Self.resource(file,"js"))
            try check()
        }
        // The files go to the engine as text: it reads them once, instead of Swift reading and writing them first.
        try give(["modelText":Self.resource("model","json"),"historyText":Self.resource("ratings-history","json")])
        policyVersion=Int(try run("""
            {const model=JSON.parse(modelText),selfPlay=model.processModel?.selfPlay;
            Engine.configure(model);
            if(model.teamModel&&model.teamFormTraining)Feeds.configureTeamForm(model.teamModel,model.teamFormTraining);
            if(model.ratingModel?.params)Ratings.configure(model.ratingModel.params,JSON.parse(historyText));
            historyText=null;Number.isInteger(selfPlay?.version)?selfPlay.version:0}
            """).toInt32())
        // A stored policy that no longer validates (for example after an app update
        // bundles a newer one) is ignored and the bundled parameters stay in use.
        if let policy { _ = try? applyPolicy(policy) }
        for text in past { try? remember(text) }
    }
    private func give(_ texts: [String:String]) {
        for (name,text) in texts {context.setObject(text,forKeyedSubscript:name as NSString)}
    }
    private func run(_ script: String) throws -> JSValue {
        let value=context.evaluateScript(script)
        try check()
        guard let value else{throw GameError.message("engine")}
        return value
    }
    /// Validates a downloaded policy against the bundled model in JavaScript and, if it
    /// is acceptable, reconfigures the engine. New matches use it; started matches keep
    /// the parameters frozen into their saved state.
    @discardableResult func applyPolicy(_ text: String) throws -> Int {
        give(["policyText":text])
        let version=try run("""
            {const policy=JSON.parse(policyText);policyText=null;
            const merged=Number.isInteger(policy?.version)?Engine.withPolicy(JSON.parse(modelText),policy):null;
            if(merged)Engine.configure(merged);merged?policy.version:null}
            """)
        guard version.isNumber else { throw GameError.message("policy") }
        policyVersion=Int(version.toInt32())
        return policyVersion
    }
    /// The trained nets of an earlier policy, for matches that began with them. Nothing else of it is used.
    private func remember(_ text: String) throws {
        give(["policyText":text])
        _=try run("Engine.remember(JSON.parse(policyText));policyText=null")
    }
    nonisolated static func resource(_ file: String,_ ext: String) throws -> String {
        guard let url=Bundle.main.url(forResource:file,withExtension:ext) else{throw GameError.message("resource-"+file)}
        return try String(contentsOf:url,encoding:.utf8)
    }
    /// Runs the trained nets of a policy; the films use the same file.
    nonisolated static func netRunner() throws -> String {
        guard let url=Bundle.main.url(forResource:"net",withExtension:"js",subdirectory:"Film") else{throw GameError.message("resource-net")}
        return try String(contentsOf:url,encoding:.utf8)
    }
    // This JSContext belongs only to this worker. UI sessions never cross the actor boundary.
    nonisolated static func forecast(_ snapshots:[String:String],policies:[String]=[]) throws -> [String:Double] {
        try Task.checkCancellation()
        guard let js=JSContext() else{throw GameError.message("javascript")}
        NetMaths.install(js)
        js.evaluateScript(try netRunner())
        for file in ["engine","device"] {js.evaluateScript(try resource(file,"js"))}
        let model=try JSONSerialization.jsonObject(with:Data(resource("model","json").utf8))
        let engine=js.objectForKeyedSubscript("Engine")
        engine?.invokeMethod("configure",withArguments:[model])
        // A match under way needs the trained nets it began with; everything else is in its saved state.
        for text in policies {
            if let policy=try? JSONSerialization.jsonObject(with:Data(text.utf8)) {engine?.invokeMethod("remember",withArguments:[policy])}
        }
        guard js.exception==nil,let device=js.objectForKeyedSubscript("Device") else{throw GameError.message("engine")}
        var deadlines:[String:Double]=[:]
        for (id,snapshot) in snapshots {
            try Task.checkCancellation()
            guard let result=device.invokeMethod("forecast",withArguments:[snapshot]),js.exception==nil,result.isNumber else{throw GameError.message("clock")}
            deadlines[id]=result.toDouble()
        }
        return deadlines
    }
    /// Plays the rest of the season out thousands of times, away from the main thread.
    nonisolated static func seasonOdds(_ input:Data) throws -> SeasonOdds {
        guard let js=JSContext() else{throw GameError.message("javascript")}
        js.evaluateScript(try resource("season-odds","js"))
        guard js.exception==nil,let api=js.objectForKeyedSubscript("SeasonOdds"),
              let result=api.invokeMethod("run",withArguments:[String(decoding:input,as:UTF8.self)]),
              js.exception==nil,let text=result.toString() else{throw GameError.message("engine")}
        return try JSONDecoder().decode(SeasonOdds.self,from:Data(text.utf8))
    }
    private func check() throws {
        if let error=context.exception { let message=error.toString() ?? "engine"; context.exception=nil; throw GameError.message(message.replacingOccurrences(of:"Error: ",with:"")) }
    }
    private func raw(_ api: String,_ method: String,_ args: [Any]) throws -> Data {
        let data=try JSONSerialization.data(withJSONObject:args)
        let result=context.objectForKeyedSubscript("callJSON")?.call(withArguments:[api,method,String(decoding:data,as:UTF8.self)])
        try check(); guard let value=result?.toString() else {throw GameError.message("engine")}
        return Data(value.utf8)
    }
    func call<T: Decodable>(_ api: String,_ method: String,_ args: [Any],as: T.Type = T.self) throws -> T {
        try decoder.decode(T.self,from:raw(api,method,args))
    }
    /// A saved match leaves and enters the engine as it is stored. Through `call` its text, close to a
    /// megabyte, would be quoted, unquoted and copied several times on the main thread.
    func save(_ id: String) throws -> String { try text("save",[id]) }
    func restore(_ state: String) throws { _ = try text("restore",[state]) }
    private func text(_ method: String,_ args: [Any]) throws -> String {
        let result=context.objectForKeyedSubscript("Device")?.invokeMethod(method,withArguments:args)
        try check()
        guard let result,result.isString,let value=result.toString() else{throw GameError.message("engine")}
        return value
    }
    func roster(_ data: Data) async throws -> [Payload] {
        let json=try await Task.detached(priority:.utility){try Self.decodeRoster(data)}.value
        return try json.decodedRows()
    }
    nonisolated private static func decodeRoster(_ data:Data)throws->Data{
        guard let js=JSContext(),let shim=Bundle.main.url(forResource:"js-shim",withExtension:"js"),let bundle=Bundle.main.url(forResource:"roster-reader",withExtension:"js") else{throw GameError.message("parquet")}
        js.evaluateScript(try String(contentsOf:shim,encoding:.utf8))
        js.evaluateScript(try String(contentsOf:bundle,encoding:.utf8))
        var result:Result<Data,Error>?
        let success: @convention(block) (String)->Void = {result = .success(Data($0.utf8))}
        let fail: @convention(block) (String)->Void = {_ in result = .failure(GameError.message("parquet"))}
        js.setObject(success,forKeyedSubscript:"onSuccess" as NSString);js.setObject(fail,forKeyedSubscript:"onFail" as NSString)
        js.setObject(data.base64EncodedString(),forKeyedSubscript:"sourceBytes" as NSString)
        js.evaluateScript("RosterReader.decode(sourceBytes,onSuccess,onFail)")
        let deadline=ProcessInfo.processInfo.systemUptime+15
        while result==nil && js.exception==nil && ProcessInfo.processInfo.systemUptime<deadline {
            js.evaluateScript("void 0")
            _=RunLoop.current.run(mode:.default,before:Date(timeIntervalSinceNow:0.005))
        }
        guard let result else{throw GameError.message("parquet")};return try result.get()
    }
}
/// Work done on another core while this thread goes on; `value` waits for it.
final class Ahead<Value>: @unchecked Sendable {
    private var result: Result<Value,Error>?
    private let done=DispatchGroup()
    init(_ work: @escaping @Sendable () throws -> Value) {
        done.enter()
        DispatchQueue.global(qos:.userInteractive).async {
            self.result=Result(catching:work)
            self.done.leave()
        }
    }
    func value() throws -> Value {
        done.wait()
        return try result!.get()
    }
}
/// A match played to full time away from the main thread, ready to be stored.
struct FinishedMatch: Sendable {
    let phase: String,score: [Int],state: String,check: String,packed: Data,report: [ReportPlayer],share: String?
    nonisolated init(_ values: [String:Any]) throws {
        guard let phase=values["phase"] as? String,let score=values["score"] as? [Int],score.count==2,
              let state=values["state"] as? String,let check=values["check"] as? String,
              let report=values["report"] as? String else{throw GameError.message("engine")}
        self.phase=phase;self.score=score;self.state=state;self.check=check
        packed=try Database.pack(state)
        self.report=try JSONDecoder().decode([ReportPlayer].self,from:Data(report.utf8))
        share=values["share"] as? String
    }
}
/// What an engine needs to play a match on: the policies are texts as downloaded.
struct FinishOrder: Sendable {
    let id,state: String,time: Double,policy: String?,past: [String]
    /// App and policy version for the optional shared record, as JSON; nil when none is wanted.
    let share: String?
    var policies: [String] {[policy ?? ""]+past}
}
/// The engine and its trained parameters loaded into a fresh page or context, the same way in both.
private enum EngineSetup {
    static func scripts() throws -> [String] {
        try [Runtime.netRunner()]+["engine","device"].map{try Runtime.resource($0,"js")}
    }
    /// Takes modelText, policyText and pastTexts. A policy that no longer fits this version is left out, as in Runtime.
    static let configure="""
        Engine.configure(JSON.parse(modelText));
        if(policyText)try{const merged=Engine.withPolicy(JSON.parse(modelText),JSON.parse(policyText));if(merged)Engine.configure(merged)}catch{}
        for(const text of pastTexts)try{Engine.remember(JSON.parse(text))}catch{}
        """
    static let settle="return Device.settle(stateText,now,shareText?JSON.parse(shareText):null)"
}
/// Plays matches in a web page that is never shown. Only there does iOS let JavaScript be compiled, which
/// makes the engine several times as fast as in the app's own context. The page loads nothing from outside.
/// A page is used until `close`; then a new one takes its place.
@MainActor final class PageFinisher: NSObject, WKNavigationDelegate {
    private enum Stage {case fresh,loading,ready,closed}
    private var stage=Stage.fresh
    private var policies: [String]=[]
    private var web: WKWebView?
    private var queue: Task<Void,Never>?
    private var opened: CheckedContinuation<Void,Error>?
    /// Starts loading the page, once; it keeps these parameters. False when it has others or is closed.
    @discardableResult func prepare(policy: String?,past: [String]) -> Bool {
        let wanted=[policy ?? ""]+past
        if stage == .fresh {
            stage = .loading;policies=wanted
            Task{@MainActor in do {try await load();if stage == .loading {stage = .ready}} catch {close()}}
        }
        return stage != .closed && policies==wanted
    }
    /// Whether the page can take a match within `seconds`; it goes on loading if not. Throws when it cannot load.
    func ready(within seconds: Double) async throws -> Bool {
        let end=ProcessInfo.processInfo.systemUptime+seconds
        while stage != .ready {
            guard stage == .loading else{throw GameError.message("engine")}
            if ProcessInfo.processInfo.systemUptime>=end {return false}
            try await Task.sleep(for:.milliseconds(20))
        }
        return true
    }
    /// One match after another; a page that stalls or is closed by the system throws.
    func finish(_ order: FinishOrder) async throws -> FinishedMatch {
        let before=queue
        let work=Task{@MainActor () throws -> FinishedMatch in
            await before?.value
            guard stage == .ready,policies==order.policies else{throw GameError.message("engine")}
            let value=try await call(EngineSetup.settle,["stateText":order.state,"now":order.time,"shareText":order.share ?? NSNull()],limit:10)
            guard let values=value as? [String:Any] else{throw GameError.message("engine")}
            let parts=Parts(values:values)
            return try await Task.detached(priority:.userInitiated){try FinishedMatch(parts.values)}.value
        }
        queue=Task{_ = try? await work.value}
        return try await work.value
    }
    func close() {
        web?.navigationDelegate=nil
        web?.stopLoading()
        web?.removeFromSuperview()
        web=nil;stage = .closed
        arrived(.failure(GameError.message("engine")))
    }
    private struct Parts: @unchecked Sendable { let values: [String:Any] }
    private func load() async throws {
        let setup=WKWebViewConfiguration()
        setup.websiteDataStore = .nonPersistent()
        let view=WKWebView(frame:.zero,configuration:setup)
        view.navigationDelegate=self
        // A page outside any window may be slowed down or put to sleep: this one lies, a point in size, behind the app.
        view.isUserInteractionEnabled=false
        view.accessibilityElementsHidden=true
        view.frame=CGRect(x:0,y:0,width:1,height:1)
        UIApplication.shared.connectedScenes.compactMap{($0 as? UIWindowScene)?.keyWindow}.first?.insertSubview(view,at:0)
        web=view
        let t0=Date();func lap(_ n:String){print("TIMING load",n,Int(Date().timeIntervalSince(t0)*1000))}
        try await withCheckedThrowingContinuation{(ready:CheckedContinuation<Void,Error>) in
            opened=ready
            view.loadHTMLString("<!doctype html><meta charset=utf-8>",baseURL:nil)
            Task{[weak self,weak view] in
                try? await Task.sleep(for:.seconds(30))
                if let view,self?.web===view {self?.arrived(.failure(GameError.message("engine")))}
            }
        }
        lap("opened")
        for script in try EngineSetup.scripts() {_ = try await call("(0,eval)(source);return true",["source":script],limit:15)}
        _ = try await call(EngineSetup.configure+";return true",["modelText":Runtime.resource("model","json"),"policyText":policies[0],"pastTexts":Array(policies.dropFirst())],limit:15)
        lap("ready")
    }
    private func arrived(_ result: Result<Void,Error>) {
        let waiting=opened
        opened=nil
        waiting?.resume(with:result)
    }
    /// A call the page does not answer in time fails; its late answer is ignored.
    private func call(_ body: String,_ arguments: [String:Any],limit: Double) async throws -> Any? {
        guard let web else{throw GameError.message("engine")}
        final class Once {var waiting: CheckedContinuation<Parts,Error>?}
        let once=Once()
        func answer(_ result: Result<Parts,Error>) {
            let waiting=once.waiting
            once.waiting=nil
            waiting?.resume(with:result)
        }
        let result=try await withCheckedThrowingContinuation{(waiting:CheckedContinuation<Parts,Error>) in
            once.waiting=waiting
            web.callAsyncJavaScript(body,arguments:arguments,in:nil,in:.page){result in
                answer(result.map{Parts(values:["":$0])})
            }
            Task{
                try? await Task.sleep(for:.seconds(limit))
                answer(.failure(GameError.message("engine")))
            }
        }
        return result.values[""]
    }
    func webView(_ webView: WKWebView,didFinish navigation: WKNavigation!) {arrived(.success(()))}
    func webView(_ webView: WKWebView,didFail navigation: WKNavigation!,withError error: Error) {arrived(.failure(error))}
    func webView(_ webView: WKWebView,didFailProvisionalNavigation navigation: WKNavigation!,withError error: Error) {arrived(.failure(error))}
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {close()}
}
/// Plays matches to full time in a JavaScript context of its own: slower than a page, and always there.
/// The engine and its trained parameters are loaded once and kept for the next match of a round, until `close`.
actor MatchFinisher {
    private var context: JSContext?
    private var loaded: [String] = []
    func finish(_ order: FinishOrder) throws -> FinishedMatch {
        if context==nil || loaded != order.policies {context=try Self.engine(order);loaded=order.policies}
        guard let js=context else{throw GameError.message("engine")}
        js.setObject(order.state,forKeyedSubscript:"stateText" as NSString)
        js.setObject(order.time,forKeyedSubscript:"now" as NSString)
        js.setObject(order.share ?? "",forKeyedSubscript:"shareText" as NSString)
        let value=js.evaluateScript("(function(){"+EngineSetup.settle+"})()")
        js.evaluateScript("stateText=null")
        if let error=js.exception {
            js.exception=nil
            throw GameError.message((error.toString() ?? "engine").replacingOccurrences(of:"Error: ",with:""))
        }
        guard let values=value?.toDictionary() as? [String:Any] else{throw GameError.message("engine")}
        return try FinishedMatch(values)
    }
    func close() {context=nil;loaded=[]}
    private static func engine(_ order: FinishOrder) throws -> JSContext {
        guard let js=JSContext() else{throw GameError.message("javascript")}
        NetMaths.install(js)
        for script in try EngineSetup.scripts() {js.evaluateScript(script)}
        js.setObject(try Runtime.resource("model","json"),forKeyedSubscript:"modelText" as NSString)
        js.setObject(order.policy ?? "",forKeyedSubscript:"policyText" as NSString)
        js.setObject(order.past,forKeyedSubscript:"pastTexts" as NSString)
        js.evaluateScript(EngineSetup.configure)
        guard js.exception==nil else{throw GameError.message("engine")}
        js.evaluateScript("modelText=policyText=pastTexts=null")
        js.exception=nil
        return js
    }
}
/// The matrix product of Film/net.js, which would be slow in JavaScript without its compiler. It adds in the
/// same order with the same rounding, so a match runs the same to the last bit with or without it.
enum NetMaths {
    static func install(_ js:JSContext) {
        guard let context=js.jsGlobalContextRef else{return}
        let name=JSStringCreateWithUTF8CString("netTimes")
        defer{JSStringRelease(name)}
        // netTimes(x,rows,width,from,weights,inputs,outputs,offsets or null,result) -> true when done
        let function=JSObjectMakeFunctionWithCallback(context,name){context,_,_,count,arguments,_ in
            let no=JSValueMakeBoolean(context,false)
            guard let context,count==9,let arguments else{return no}
            func floats(_ i:Int)->UnsafeMutableBufferPointer<Float>? {
                guard let value=arguments[i],JSValueGetTypedArrayType(context,value,nil)==kJSTypedArrayTypeFloat32Array,
                      let object=JSValueToObject(context,value,nil),let start=JSObjectGetTypedArrayBytesPtr(context,object,nil) else{return nil}
                // The pointer is to the buffer; net.js never uses a part of one.
                guard JSObjectGetTypedArrayByteOffset(context,object,nil)==0 else{return nil}
                let length=JSObjectGetTypedArrayLength(context,object,nil)
                return UnsafeMutableBufferPointer(start:start.assumingMemoryBound(to:Float.self),count:length)
            }
            func whole(_ i:Int)->Int {
                let value=JSValueToNumber(context,arguments[i],nil)
                return value>=0&&value<=1_000_000 ? Int(value):-1
            }
            let rows=whole(1),width=whole(2),from=whole(3),inputs=whole(5),outputs=whole(6)
            guard let x=floats(0),let w=floats(4),let y=floats(8),rows>0,width>0,from>=0,inputs>0,outputs>0,from+inputs<=width,
                  x.count==rows*width,w.count==inputs*outputs,y.count==rows*outputs else{return no}
            var offsets:UnsafeMutableBufferPointer<Float>?
            if !JSValueIsNull(context,arguments[7]) {
                guard let b=floats(7),b.count==outputs else{return no}
                offsets=b
            }
            for r in 0..<rows {
                let out=y.baseAddress!+r*outputs
                for j in 0..<outputs {out[j]=offsets?[j] ?? 0}
                for i in 0..<inputs {
                    let v=Double(x[r*width+from+i])
                    if v==0 {continue}
                    let row=w.baseAddress!+i*outputs
                    for j in 0..<outputs {out[j]=Float(Double(out[j])+v*Double(row[j]))}
                }
            }
            return JSValueMakeBoolean(context,true)
        }
        JSObjectSetProperty(context,JSContextGetGlobalObject(context),name,function,JSPropertyAttributes(kJSPropertyAttributeNone),nil)
    }
}
private extension Data {
    func decodedRows() throws -> [Payload] {
        guard let value=try JSONSerialization.jsonObject(with:self) as? [Payload] else {throw GameError.message("parquet")}
        return value
    }
}

