import Foundation
import JavaScriptCore

@MainActor
final class Runtime {
    private let context: JSContext
    /// Version of the match decision policy in use: the bundled one, or a newer one
    /// downloaded by LeagueStore.checkPolicyUpdate().
    private(set) var policyVersion = 0
    /// The bundled model.json, parsed once: applyPolicy merges every downloaded policy into it.
    private let bundledModel: Any
    private let decoder = JSONDecoder()
    init(policy: String? = nil,past: [String] = []) throws {
        guard let js = JSContext() else { throw GameError.message("javascript") }
        context = js
        NetMaths.install(js)
        let model = try JSONSerialization.jsonObject(with:Data(Self.resource("model","json").utf8))
        bundledModel = model
        js.evaluateScript(try Self.netRunner())
        try check()
        for file in ["feeds", "engine", "device", "ratings"] {
            js.evaluateScript(try Self.resource(file,"js"))
            try check()
        }
        policyVersion = Self.bundledPolicyVersion(model)
        _ = try raw("Engine","configure",[model])
        // A stored policy that no longer validates (for example after an app update
        // bundles a newer one) is ignored and the bundled parameters stay in use.
        if let policy { _ = try? applyPolicy(policy) }
        for text in past { try? remember(text) }
        if let values=model as? Payload,let prior=values["teamModel"],let training=values["teamFormTraining"] {
            _ = try raw("Feeds","configureTeamForm",[prior,training])
        }
        if let values=model as? Payload,let ratings=values["ratingModel"] as? Payload,let params=ratings["params"] {
            let history=try JSONSerialization.jsonObject(with:Data(Self.resource("ratings-history","json").utf8))
            _ = try raw("Ratings","configure",[params,history])
        }
    }
    nonisolated private static func bundledPolicyVersion(_ model: Any) -> Int {
        ((model as? Payload)?["processModel"] as? Payload)?["selfPlay"].flatMap { ($0 as? Payload)?["version"] as? Int } ?? 0
    }
    /// Validates a downloaded policy against the bundled model in JavaScript and, if it
    /// is acceptable, reconfigures the engine. New matches use it; started matches keep
    /// the parameters frozen into their saved state.
    @discardableResult func applyPolicy(_ text: String) throws -> Int {
        guard let policy = try JSONSerialization.jsonObject(with:Data(text.utf8)) as? Payload else { throw GameError.message("policy") }
        let merged = try JSONSerialization.jsonObject(with:raw("Engine","withPolicy",[bundledModel,policy]),options:.fragmentsAllowed)
        guard let merged = merged as? Payload, let version = policy["version"] as? Int else { throw GameError.message("policy") }
        _ = try raw("Engine","configure",[merged])
        policyVersion = version
        return version
    }
    /// The trained nets of an earlier policy, for matches that began with them. Nothing else of it is used.
    private func remember(_ text: String) throws {
        _ = try raw("Engine","remember",[try JSONSerialization.jsonObject(with:Data(text.utf8))])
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
/// Plays matches to full time away from the main thread. The engine and its trained parameters are loaded
/// once and kept for the next match of a round, until `close`.
actor MatchFinisher {
    struct Finished: Sendable { let phase: String; let score: [Int]; let state: String }
    private var context: JSContext?
    private var loaded: [String] = []
    func finish(_ state: String,id: String,at time: Double,policy: String?,past: [String]) throws -> Finished {
        let texts=[policy ?? ""]+past
        if context==nil || loaded != texts {context=try Self.engine(policy,past);loaded=texts}
        guard let js=context,let device=js.objectForKeyedSubscript("Device") else{throw GameError.message("engine")}
        func call(_ method: String,_ arguments: [Any]) throws -> JSValue {
            let value=device.invokeMethod(method,withArguments:arguments)
            if let error=js.exception {
                js.exception=nil
                throw GameError.message((error.toString() ?? "engine").replacingOccurrences(of:"Error: ",with:""))
            }
            guard let value else{throw GameError.message("engine")}
            return value
        }
        _=try call("restore",[state])
        defer{_=device.invokeMethod("release",withArguments:[id]);js.exception=nil}
        let result=try call("finishNow",[id,time]),saved=try call("save",[id])
        guard let phase=result.forProperty("phase")?.toString(),let score=result.forProperty("score")?.toArray() as? [Int],
              score.count==2,saved.isString,let text=saved.toString() else{throw GameError.message("engine")}
        return Finished(phase:phase,score:score,state:text)
    }
    func close() {context=nil;loaded=[]}
    /// The same parameters as the app's own Runtime: the bundled model with the policy in use, and the nets
    /// of earlier policies for matches that began with them.
    private static func engine(_ policy: String?,_ past: [String]) throws -> JSContext {
        guard let js=JSContext() else{throw GameError.message("javascript")}
        NetMaths.install(js)
        js.evaluateScript(try Runtime.netRunner())
        for file in ["engine","device"] {js.evaluateScript(try Runtime.resource(file,"js"))}
        js.setObject(try Runtime.resource("model","json"),forKeyedSubscript:"modelText" as NSString)
        js.evaluateScript("Engine.configure(JSON.parse(modelText))")
        guard js.exception==nil else{throw GameError.message("engine")}
        for (i,text) in ([policy].compactMap{$0}+past).enumerated() {
            js.setObject(text,forKeyedSubscript:"policyText" as NSString)
            // A policy that no longer fits this version of the app is left out, as in Runtime.
            if i==0,policy != nil {js.evaluateScript("{const merged=Engine.withPolicy(JSON.parse(modelText),JSON.parse(policyText));if(merged)Engine.configure(merged)}")}
            else {js.evaluateScript("Engine.remember(JSON.parse(policyText))")}
            js.exception=nil
        }
        js.evaluateScript("modelText=policyText=null")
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

