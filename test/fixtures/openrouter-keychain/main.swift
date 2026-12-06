import Foundation
import Security
import LocalAuthentication

var calls = 0
let disabled = OpenRouterConnection.loadKey(enabled: false) { _, _ in
    calls += 1
    return errSecInteractionNotAllowed
}
precondition(disabled == nil && calls == 0)

let unavailable = OpenRouterConnection.loadKey { query, _ in
    calls += 1
    let value = query as NSDictionary
    precondition(value[kSecUseAuthenticationUI] as? String == kSecUseAuthenticationUIFail as String)
    precondition((value[kSecUseAuthenticationContext] as? LAContext)?.interactionNotAllowed == true)
    return errSecInteractionNotAllowed
}
precondition(unavailable == nil && calls == 1)

let available = OpenRouterConnection.loadKey { query, result in
    let value = query as NSDictionary
    precondition(value[kSecClass] as? String == kSecClassGenericPassword as String)
    precondition(value[kSecAttrAccount] as? String == "active")
    precondition(value[kSecReturnData] as? Bool == true)
    result?.pointee = Data("synthetic-test-key".utf8) as CFData
    return errSecSuccess
}
precondition(available == "synthetic-test-key")
print("disabled/no-interaction/success PASS")
