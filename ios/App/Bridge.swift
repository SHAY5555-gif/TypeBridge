import Foundation
import CryptoKit
import Security

typealias JSON = [String: Any]

extension Data {
    var url64: String { base64EncodedString().replacingOccurrences(of: "=", with: "").replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_") }
    init(url64: String) throws {
        let value = url64.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        guard let data = Data(base64Encoded: value + String(repeating: "=", count: (4 - value.count % 4) % 4)) else { throw Bridge.invalid }
        self = data
    }
    var hex: String { map { String(format: "%02x", $0) }.joined() }
}
extension Dictionary where Key == String, Value == Any {
    func string(_ key: String) throws -> String {
        guard let value = self[key] as? String, !value.isEmpty else { throw Bridge.invalid }
        return value
    }
}

struct Connection: Codable, Equatable, Identifiable {
    enum Kind: String, Codable { case guest, paired, server }
    var kind: Kind
    var origin: String
    var token: String
    var name: String
    var room = ""
    var publicKey = ""
    var expiresAt: Double?
    var id = UUID()
}

struct Envelope {
    let id = UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()
    let key = SymmetricKey(size: .bits256)
    let json: JSON

    init(publicKey: String, payload: JSON) throws {
        let der = try Data(url64: publicKey)
        let attributes: [CFString: Any] = [kSecAttrKeyType: kSecAttrKeyTypeRSA, kSecAttrKeyClass: kSecAttrKeyClassPublic]
        guard let rsa = SecKeyCreateWithData(der as CFData, attributes as CFDictionary, nil),
              SecKeyIsAlgorithmSupported(rsa, .encrypt, .rsaEncryptionOAEPSHA256),
              let wrapped = SecKeyCreateEncryptedData(rsa, .rsaEncryptionOAEPSHA256, key.withUnsafeBytes { Data($0) } as CFData, nil) as Data? else { throw Bridge.invalid }
        let box = try AES.GCM.seal(JSONSerialization.data(withJSONObject: payload), using: key,
                                   authenticating: Data("TypeBridge/1/\(id)/request".utf8))
        json = ["id": id, "key": wrapped.url64, "iv": Data(box.nonce).url64, "data": (box.ciphertext + box.tag).url64]
    }

    func open(_ value: JSON) throws -> JSON {
        guard try value.string("id") == id else { throw Bridge.invalid }
        let data = try Data(url64: value.string("data"))
        guard data.count >= 16 else { throw Bridge.invalid }
        let box = try AES.GCM.SealedBox(nonce: AES.GCM.Nonce(data: Data(url64: value.string("iv"))),
                                       ciphertext: data.dropLast(16), tag: data.suffix(16))
        let clear = try AES.GCM.open(box, using: key, authenticating: Data("TypeBridge/1/\(id)/response".utf8))
        return try Bridge.object(clear)
    }
}

final class Bridge: NSObject, URLSessionTaskDelegate {
    static let invalid = BridgeError.message("נתוני החיבור או התשובה אינם תקינים")
    static let cloud = "https://typebridge-cloud.vercel.app"
    static let shared = Bridge()
    private lazy var session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.urlCache = nil
        config.timeoutIntervalForRequest = 300
        return URLSession(configuration: config, delegate: self, delegateQueue: nil)
    }()

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }

    static func object(_ data: Data) throws -> JSON {
        guard let json = try JSONSerialization.jsonObject(with: data) as? JSON else { throw invalid }
        return json
    }
    static func origin(_ raw: String) throws -> String {
        guard var parts = URLComponents(string: raw), parts.scheme == "https", let host = parts.host, !host.isEmpty,
              parts.user == nil, parts.password == nil, parts.query == nil, parts.fragment == nil,
              parts.path == "/" || parts.path.isEmpty else { throw invalid }
        parts.path = ""
        guard let result = parts.url?.absoluteString else { throw invalid }
        return result
    }
    static func manualConnection(server: String, code: String) throws -> Connection {
        let origin = try origin(server)
        guard code.count >= 32 else { throw BridgeError.message("קוד החיבור קצר מדי") }
        return Connection(kind: .server, origin: origin, token: code, name: URL(string: origin)?.host ?? origin)
    }
    func http(_ address: String, _ body: JSON?, token: String = "") async throws -> JSON {
        guard let url = URL(string: address) else { throw Self.invalid }
        var req = URLRequest(url: url)
        if !token.isEmpty { req.setValue("Bearer " + token, forHTTPHeaderField: "Authorization") }
        if let body {
            req.httpMethod = "POST"
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let (data, response) = try await session.data(for: req)
        guard let http = response as? HTTPURLResponse else { throw Self.invalid }
        guard (200..<300).contains(http.statusCode) else { throw BridgeError.message("הבקשה נכשלה (HTTP \(http.statusCode))") }
        return try Self.object(data)
    }

    func request(_ connection: Connection, _ path: String, _ body: JSON? = nil) async throws -> JSON {
        if let expiry = connection.expiresAt, expiry <= Date().timeIntervalSince1970 * 1000 { throw BridgeError.message("פג תוקף ההזמנה") }
        if connection.kind != .paired { return try await http(connection.origin + path, body, token: connection.token) }
        var payload: JSON = ["method": body == nil ? "GET" : "POST", "path": path, "token": connection.token]
        if let body { payload["body"] = body }
        let request = try Envelope(publicKey: connection.publicKey, payload: payload)
        let reply = try await http(connection.origin + "/room/" + connection.room + "/request", request.json)
        let opened = try request.open(reply)
        guard let status = opened["status"] as? Int, (200..<300).contains(status), let value = opened["body"] as? JSON else {
            throw BridgeError.message("המחשב לא הצליח להשלים את הפעולה")
        }
        return value
    }

    static func invitation(_ raw: String) throws -> JSON {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.utf8.count <= 4096 else { throw invalid }
        let prefix = "typebridge://pair?data="
        guard let json = try? object(trimmed.hasPrefix(prefix) ? Data(url64: String(trimmed.dropFirst(prefix.count))) : Data(trimmed.utf8)) else {
            throw BridgeError.message("קוד ההזמנה אינו תקין")
        }
        if let expiry = json["expiresAt"] as? Double, expiry > 0, expiry < Date().timeIntervalSince1970 * 1000 { throw BridgeError.message("פג תוקף ההזמנה") }
        switch json["v"] as? Int {
        case 1:
            _ = try origin(json.string("relay"))
            let hash = try Data(SHA256.hash(data: Data(url64: json.string("publicKey")))).hex
            guard try hash == json.string("room"), try json.string("invite").range(of: "^[a-zA-Z0-9_-]{43}$", options: .regularExpression) != nil,
                  (json["expiresAt"] as? Double ?? 0) > 0 else { throw invalid }
        case 2:
            _ = try origin(json.string("cloudUrl"))
            _ = try json.string("hostDeviceId")
            guard try json.string("invite").count >= 12 else { throw invalid }
        default: throw invalid
        }
        return json
    }

    func pair(_ qr: JSON, installation: String, ttl: String) async throws -> Connection {
        let invite = try qr.string("invite")
        let body: JSON = ["invite": invite, "installationId": installation, "name": "iPhone"]
        if qr["v"] as? Int == 2 {
            let url = try Self.origin(qr.string("cloudUrl"))
            let result = try await http(url + "/api/cloud/pair/claim", body.merging(["ttl": ttl]) { _, v in v })
            let session = result["session"] as? JSON ?? [:]
            return try Connection(kind: .guest, origin: url, token: result.string("guestToken"), name: session["hostName"] as? String ?? "מחשב אורח", expiresAt: session["expiresAt"] as? Double)
        }
        var connection = try Connection(kind: .paired, origin: Self.origin(qr.string("relay")), token: "", name: "", room: qr.string("room"), publicKey: qr.string("publicKey"))
        let result = try await request(connection, "/api/pair", body)
        connection.token = try result.string("token")
        connection.name = try result.string("name")
        return connection
    }

    func send(_ text: String, id: String, target: String, connection: Connection) async throws -> JSON {
        var body: JSON = ["requestId": id, "desktopTargetId": target]
        if connection.kind == .guest {
            body["useGuest"] = true
            let device = try await request(connection, "/api/cloud/delivery-target", body)
            let recipient = try device.string("id")
            let message: JSON = ["id": id, "recipient": recipient, "text": text]
            body["envelope"] = try Envelope(publicKey: device.string("publicKey"), payload: message).json
            body["recipient"] = recipient
            let retryKey: Data
            if let saved = try Keychain.read("delivery-retry") { retryKey = saved }
            else {
                retryKey = SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) }
                try Keychain.save("delivery-retry", retryKey)
            }
            body["retryTag"] = try Data(HMAC<SHA256>.authenticationCode(for: JSONSerialization.data(withJSONObject: message, options: [.sortedKeys]), using: SymmetricKey(data: retryKey))).hex
            body["waitMs"] = 5000
        } else { body["text"] = text }
        return try await request(connection, "/api/desktop/send", body)
    }
}
