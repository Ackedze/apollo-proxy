import Foundation
import Security
import CryptoKit

let issuer = "apollo-editorial-stable-20261205"
let query: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: "Apollo Editorial Profile Publisher",
    kSecAttrAccount as String: issuer
]

func readKey() throws -> Curve25519.Signing.PrivateKey? {
    var request = query
    request[kSecReturnData as String] = true
    var value: CFTypeRef?
    let status = SecItemCopyMatching(request as CFDictionary, &value)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess, let bytes = value as? Data else {
        throw NSError(domain: "EditorialPublisher", code: Int(status))
    }
    return try Curve25519.Signing.PrivateKey(rawRepresentation: bytes)
}

do {
    let command = CommandLine.arguments.dropFirst().first
    var key = try readKey()
    if command == "init", key == nil {
        let created = Curve25519.Signing.PrivateKey()
        var item = query
        item[kSecValueData as String] = created.rawRepresentation
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let status = SecItemAdd(item as CFDictionary, nil)
        guard status == errSecSuccess else {
            throw NSError(domain: "EditorialPublisher", code: Int(status))
        }
        key = created
    }
    guard let key = key else { throw NSError(domain: "EditorialPublisher", code: 2) }
    let result: [String: String]
    switch command {
    case "init", "public":
        result = ["issuer": issuer, "publicKey": key.publicKey.rawRepresentation.base64EncodedString()]
    case "sign":
        let message = FileHandle.standardInput.readDataToEndOfFile()
        guard message.starts(with: Data("Apollo editorial profile authorization v1\0".utf8)) else {
            throw NSError(domain: "EditorialPublisher", code: 3)
        }
        result = ["signature": try key.signature(for: message).base64EncodedString()]
    default:
        throw NSError(domain: "EditorialPublisher", code: 4)
    }
    FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: result))
} catch {
    FileHandle.standardError.write(Data("EDITORIAL_PUBLISHER_KEYCHAIN_FAILED:\((error as NSError).code)\n".utf8))
    exit(1)
}
