import Foundation
import Security

enum BridgeError: LocalizedError {
    case message(String)
    var errorDescription: String? {
        switch self { case .message(let text): return text }
    }
}

enum Storage {
    static func privateFolder() throws -> URL {
        let url = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
            .appendingPathComponent("TypeBridge", isDirectory: true)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true,
                                                attributes: [.protectionKey: FileProtectionType.complete])
        var resource = URLResourceValues()
        resource.isExcludedFromBackup = true
        var folder = url
        try folder.setResourceValues(resource)
        return folder
    }


}

enum Keychain {
    private static func query(_ name: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "com.typebridge.mobile",
         kSecAttrAccount as String: name]
    }
    static func read(_ name: String) throws -> Data? {
        var q = query(name)
        q[kSecReturnData as String] = true
        var item: CFTypeRef?
        let status = SecItemCopyMatching(q as CFDictionary, &item)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let value = item as? Data else { throw BridgeError.message("מחזיק המפתחות נעול") }
        return value
    }
    static func save(_ name: String, _ data: Data) throws {
        let q = query(name)
        let values: [String: Any] = [kSecValueData as String: data, kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly]
        let status = SecItemUpdate(q as CFDictionary, values as CFDictionary)
        if status == errSecSuccess { return }
        guard status == errSecItemNotFound,
              SecItemAdd(q.merging(values) { _, new in new } as CFDictionary, nil) == errSecSuccess else {
            throw BridgeError.message("שמירת פרטי החיבור נכשלה")
        }
    }
}
