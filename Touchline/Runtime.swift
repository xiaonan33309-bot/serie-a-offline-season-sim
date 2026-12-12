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
    init(policy: String? = nil) throws {
        guard let js = JSContext() else { throw GameError.message("javascript") }
        context = js
        let model = try JSONSerialization.jsonObject(with:Data(Self.resource("model","json").utf8))
        bundledModel = model
        for file in ["feeds", "engine", "device", "ratings"] {
            js.evaluateScript(try Self.resource(file,"js"))
            try check()
        }
        policyVersion = Self.bundledPolicyVersion(model)
        _ = try raw("Engine","configure",[model])
        // A stored policy that no longer validates (for example after an app update
        // bundles a newer one) is ignored and the bundled parameters stay in use.
        if let policy { _ = try? applyPolicy(policy) }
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
    nonisolated static func resource(_ file: String,_ ext: String) throws -> String {
        guard let url=Bundle.main.url(forResource:file,withExtension:ext) else{throw GameError.message("resource-"+file)}
        return try String(contentsOf:url,encoding:.utf8)
    }
    // This JSContext belongs only to this worker. UI sessions never cross the actor boundary.
    nonisolated static func forecast(_ snapshots:[String:String]) throws -> [String:Double] {
        try Task.checkCancellation()
        guard let js=JSContext() else{throw GameError.message("javascript")}
        for file in ["engine","device"] {js.evaluateScript(try resource(file,"js"))}
        let model=try JSONSerialization.jsonObject(with:Data(resource("model","json").utf8))
        js.objectForKeyedSubscript("Engine")?.invokeMethod("configure",withArguments:[model])
        guard js.exception==nil,let device=js.objectForKeyedSubscript("Device") else{throw GameError.message("engine")}
        var deadlines:[String:Double]=[:]
        for (id,snapshot) in snapshots {
            try Task.checkCancellation()
            guard let result=device.invokeMethod("forecast",withArguments:[snapshot]),js.exception==nil,result.isNumber else{throw GameError.message("clock")}
            deadlines[id]=result.toDouble()
        }
        return deadlines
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
private extension Data {
    func decodedRows() throws -> [Payload] {
        guard let value=try JSONSerialization.jsonObject(with:self) as? [Payload] else {throw GameError.message("parquet")}
        return value
    }
}

